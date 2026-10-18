const test = require("node:test");
const assert = require("node:assert/strict");
const {fields, fromExtraction} = require("./profile-names");

test("profile names restore legacy full names without overriding separate first and last names", () => {
  assert.deepEqual(fields({fullName:"Taylor van Reed"}), {firstName:"Taylor", lastName:"van Reed"});
  assert.deepEqual(fields({firstName:"", lastName:"", fullName:"Taylor Reed"}), {firstName:"Taylor", lastName:"Reed"});
  assert.deepEqual(fields({firstName:"  Taylor ", lastName:" Reed ", fullName:"Old Name"}), {firstName:"Taylor", lastName:"Reed"});
  assert.deepEqual(fields({firstName:"", lastName:"", fullName:""}), {firstName:"", lastName:""});
});

test("unknown and placeholder resume names preserve entered names while genuine extracted names fill fields", () => {
  const current = {firstName:"Taylor", lastName:"Reed"};
  for (const value of ["", "-", "--", "N/A", "unknown", "Not provided", null, {}]) {
    assert.deepEqual(fromExtraction({firstName:value, lastName:value}, current), current);
  }
  assert.deepEqual(fromExtraction({firstName:"", lastName:"", fullName:"Jamie Carter"}, current), {firstName:"Jamie", lastName:"Carter"});
  assert.deepEqual(fromExtraction({firstName:"Jamie", lastName:""}, current), {firstName:"Jamie", lastName:"Reed"});
  assert.deepEqual(fromExtraction({firstName:"Li", lastName:"O'Neil-Smith"}), {firstName:"Li", lastName:"O'Neil-Smith"});
});

test("resume generation cannot overwrite name corrections made while extraction is running", () => {
  const initial = {firstName:"Taylor", lastName:"Reed"};
  const edited = {firstName:"Morgan", lastName:"Reed"};
  assert.deepEqual(fromExtraction({firstName:"Jamie", lastName:"Carter"}, edited, initial), {firstName:"Morgan", lastName:"Carter"});
  assert.deepEqual(fromExtraction({firstName:"Jamie", lastName:"Carter"}, {firstName:"",lastName:""}, initial), {firstName:"", lastName:""});
});
