'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { EventEmitter } = require('events');

jest.mock('child_process', () => ({ spawn: jest.fn() }));
jest.mock('https', () => ({ get: jest.fn() }));

const { spawn } = require('child_process');
const https = require('https');
const tar = require('tar');
const DynamoDbLocal = require('../index');

let tmp;

async function makeArchive(file) {
    const src = path.join(tmp, 'src');
    fs.mkdirSync(path.join(src, 'DynamoDBLocal_lib'), { recursive: true });
    fs.writeFileSync(path.join(src, 'DynamoDBLocal.jar'), 'fake-jar');
    fs.writeFileSync(path.join(src, 'DynamoDBLocal_lib', 'lib.txt'), 'lib');
    const chunks = [];
    for await (const chunk of tar.create({ gzip: true }, [src])) chunks.push(chunk);
    fs.writeFileSync(file, Buffer.concat(chunks.map(c => Buffer.from(c))));
}

beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ddb-test-'));
    spawn.mockReset();
    spawn.mockReturnValue(Object.assign(new EventEmitter(), { pid: 123, kill: jest.fn() }));
});

afterEach(() => {
    DynamoDbLocal.stop(8000);
    fs.rmSync(tmp, { recursive: true, force: true });
});

test('installs from a local tar.gz with tar 8 and launches java', async () => {
    const archive = path.join(tmp, 'ddb.tar.gz');
    const installPath = path.join(tmp, 'install');
    await makeArchive(archive);
    DynamoDbLocal.configureInstaller({ installPath, downloadUrl: archive });

    const child = await DynamoDbLocal.launch(8000, null, [], false, true);

    expect(child.pid).toBe(123);
    const jar = fs.readdirSync(installPath, { recursive: true })
        .find(f => f.endsWith('DynamoDBLocal.jar'));
    expect(jar).toBeDefined();
    expect(spawn).toHaveBeenCalledWith('java', expect.arrayContaining(['-jar', '-inMemory']),
        expect.objectContaining({ cwd: installPath }));
});

test('rejects when the download responds with a non-200 status', async () => {
    https.get.mockImplementation((url, cb) => {
        cb({ statusCode: 404, headers: {} });
        return new EventEmitter();
    });
    DynamoDbLocal.configureInstaller({
        installPath: path.join(tmp, 'install2'),
        downloadUrl: 'https://example.invalid/x.tar.gz'
    });

    await expect(DynamoDbLocal.launch(8000, null, [], false, true)).rejects.toThrow(/404/);
});
