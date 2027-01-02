import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import zlib from 'node:zlib';

// Keep this test on the local deterministic decision path, without provider calls.
process.env.QIANYU_API_KEY = '';
const { createAppServer } = await import('../server/index.mjs');

const payload = {
  scene: 'day',
  world: 'aurora',
  shop: { name: 'Local café', location: '119.9745,31.7790' },
  entries: Array.from({ length: 3 }, (_, i) => ({
    id: `entry-${i}`, name: `Entrance ${i}`,
    location: `119.974${i},31.7810`, lng: 119.974 + i * 0.0001, lat: 31.781,
    walkMin: 3 + i, walkM: 250 + i * 60, driveMin: 6 + i, driveM: 900 + i * 30,
    detourM: 300 + i * 15, driveTested: true, tmcsCongestedM: 100,
    landmarks: [], corners: []
  }))
};

function request(port, path, { accept = 'identity', body } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
    const req = http.request({
      hostname: '127.0.0.1', port, path, method: data ? 'POST' : 'GET',
      headers: {
        'Accept-Encoding': accept,
        ...(data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {})
      }
    }, (res) => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('error', reject);
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.setTimeout(5000, () => req.destroy(new Error('local HTTP response timeout')));
    req.end(data);
  });
}

test('normal JSON responses compress without synchronous zlib and retain wire format', async (t) => {
  const server = createAppServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  // Directly verify that serving the compressed JSON takes no synchronous gzip path.
  const syncGzip = t.mock.method(zlib, 'gzipSync', () => { throw new Error('synchronous JSON gzip'); });
  try {
    const port = server.address().port;
    const plain = await request(port, '/api/decide', { body: payload });
    assert.equal(plain.status, 200);
    assert.ok(plain.body.length > 1024, 'fixture exercises large JSON compression');
    assert.equal(plain.headers['content-encoding'], undefined);
    assert.equal(Number(plain.headers['content-length']), plain.body.length);
    const expected = JSON.parse(plain.body);
    const [first, second, small] = await Promise.all([
      request(port, '/api/decide', { accept: 'gzip', body: payload }),
      request(port, '/api/decide', { accept: 'gzip', body: payload }),
      request(port, '/api/health', { accept: 'gzip' })
    ]);
    for (const compressed of [first, second]) {
      assert.equal(compressed.status, 200);
      assert.equal(compressed.headers['content-type'], 'application/json; charset=utf-8');
      assert.equal(compressed.headers['content-encoding'], 'gzip');
      assert.equal(compressed.headers.vary, 'Accept-Encoding');
      assert.equal(Number(compressed.headers['content-length']), compressed.body.length);
      const decoded = JSON.parse(zlib.gunzipSync(compressed.body));
      assert.deepEqual(decoded.decision, expected.decision);
      assert.equal(decoded.apiCalls, 0);
    }
    assert.equal(small.status, 200);
    assert.equal(small.headers['content-encoding'], undefined);
    assert.equal(Number(small.headers['content-length']), small.body.length);
    assert.equal(JSON.parse(small.body).ok, true);
    const missing = await request(port, '/api/unknown', { accept: 'gzip' });
    assert.equal(missing.status, 404);
    assert.equal(missing.headers['content-encoding'], undefined);
    assert.equal(JSON.parse(missing.body).error.code, 'NOT_FOUND');
    assert.equal(syncGzip.mock.callCount(), 0);
  } finally {
    syncGzip.mock.restore();
    await new Promise((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
  }
});
