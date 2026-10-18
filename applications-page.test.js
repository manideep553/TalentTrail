const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const source = fs.readFileSync(require.resolve("./portal.js"), "utf8");
const html = fs.readFileSync(require.resolve("./index.html"), "utf8");

function harness(hash = "", active = true) {
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, {hidden:true,focuses:0,scrolls:0,focus(){this.focuses++;},scrollIntoView(){this.scrolls++;}});
    return elements.get(id);
  };
  element("workspaceView").hidden=false;
  const window = { location:{hash}, history:{replaceState(_state,_title,next){window.location.hash=next;}},scrollTo(){},requestAnimationFrame:callback=>callback() };
  const context = vm.createContext({window,document:{title:"TalentTrail"},byId:element,user:active ? {id:"user"} : null,activeCustomer:active ? {id:"customer"} : null,
    workspaceReturnHash:"#customerDetails",renderApplicationHistory(){context.historyRenders++;},historyRenders:0});
  vm.runInContext(source.slice(source.indexOf("  function showView("),source.indexOf('  window.addEventListener("hashchange"')),context);
  return {context,window,element};
}

test("applications live in a separate accessible page, not at the bottom of the workspace", () => {
  const workspace = html.slice(html.indexOf('<main id="workspaceView"'),html.indexOf('</main>',html.indexOf('<main id="workspaceView"')));
  assert.ok(!workspace.includes('id="applicationProgress"'));
  const applications = html.slice(html.indexOf('<main id="applicationsView"'),html.indexOf('</main>',html.indexOf('<main id="applicationsView"')));
  for (const id of ["applicationsHeading","applicationsCustomer","applicationProgress","applicationHistory","applicationSearch","applicationStatusFilter","applicationDateFilter","refreshApplicationsBtn"]) {
    assert.ok(applications.includes(`id="${id}"`));
    assert.equal(html.split(`id="${id}"`).length-1,1);
  }
  assert.match(applications,/aria-current="page"/);
  assert.ok(!html.includes('href="#applicationProgress"'));
});

test("application route hides the workspace, restores after refresh and returns to the previous section", () => {
  const {context,window,element}=harness("#applications");
  context.showCustomerPage("#jobBoard");
  assert.equal(element("workspaceView").hidden,true);
  assert.equal(element("applicationsView").hidden,false);
  assert.equal(element("applicationsBackBtn").href,"#jobBoard");
  assert.equal(element("applicationsHeading").focuses,1);
  assert.equal(context.document.title,"Applications | TalentTrail");
  window.location.hash="#jobBoard";
  context.showCustomerPage("#applications");
  assert.equal(element("applicationsView").hidden,true);
  assert.equal(element("workspaceView").hidden,false);
  assert.equal(element("jobBoard").scrolls,1);
  assert.equal(element("jobBoardTitle").focuses,1);
  assert.equal(context.document.title,"TalentTrail");
  const refreshed=harness("#applications");
  refreshed.context.showCustomerPage();
  assert.equal(refreshed.element("applicationsView").hidden,false);
});

test("legacy application links redirect and auth/other pages hide all customer application content", () => {
  const {context,window,element}=harness("#applicationProgress");
  context.showCustomerPage();
  assert.equal(window.location.hash,"#applications");
  context.showView("authView");
  assert.equal(element("applicationsView").hidden,true);
  assert.equal(element("workspaceView").hidden,true);
  assert.equal(element("authView").hidden,false);
  const signedOut=harness("#applications",false);
  signedOut.context.showCustomerPage();
  assert.equal(signedOut.element("applicationsView").hidden,true);
});

test("Opened and Applied progress shortcuts open the applications page with their filters", () => {
  const {context,window,element}=harness();
  element("applicationSearch").value="old search";
  context.openApplications("applied");
  assert.equal(window.location.hash,"applications");
  assert.equal(element("applicationStatusFilter").value,"applied");
  assert.equal(element("applicationDateFilter").value,"all");
  assert.equal(element("applicationSearch").value,"");
  assert.equal(context.historyRenders,1);
  assert.match(source,/view === "opened" \|\| view === "applied"[\s\S]*?openApplications\(view\)/);
  assert.ok(source.includes("showCustomerPage();\n    restoreResumeFile"));
});
