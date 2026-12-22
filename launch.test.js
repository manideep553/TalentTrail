const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

test("file launches redirect to the server, preserving only the section hash", () => {
  const source = fs.readFileSync(require.resolve("./launch.js"), "utf8");
  const calls = [];
  const run = protocol => vm.runInNewContext(source, { window: { location: { protocol, hash: "#jobBoard", search: "?secret=private", replace: url => calls.push(url) } } });
  run("file:");
  assert.deepEqual(calls, ["http://127.0.0.1:4173/#jobBoard"]);
  run("http:");
  run("https:");
  assert.equal(calls.length, 1);
  const html = fs.readFileSync(require.resolve("./index.html"), "utf8");
  assert.ok(html.indexOf('./launch.js') < html.indexOf('./portal.js'));
});
