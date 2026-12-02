const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");
const licenseCode = source.match(/const LICENSE_SALT = [\s\S]+?(?=    function hasDownloadLicense)/)?.[0];
assert.ok(licenseCode, "The production verifier is present");
const now = 1796000000000;
const { verifyLicenseKey, computeDeviceSignature, salt } = vm.runInNewContext(
    licenseCode + "\n({ verifyLicenseKey, computeDeviceSignature, salt: LICENSE_SALT })",
    { window: { SpotiflyLicenseSalt: "test-fixture" }, atob, Date: { now: () => now } }
);

const uuid = "SPF-9774-D56D-682E-549C";
const otherUuid = "SPF-8821-41A0-99E3-1102";
const expires = now + 365 * 24 * 60 * 60 * 1000;
function keyFor(device, plan, expiration) {
    const payload = Buffer.from([device, plan, expiration].join("|"), "utf8").toString("base64");
    return "SPF1-" + payload + "-" + computeDeviceSignature(payload, salt);
}

const annual = keyFor(uuid, "1Y", expires);
assert.equal(verifyLicenseKey(annual, uuid).key, annual);
assert.equal(verifyLicenseKey(annual, uuid).expMs, expires);
assert.equal(verifyLicenseKey(annual, otherUuid).key, undefined);
assert.equal(verifyLicenseKey(annual + "-extra", uuid).key, undefined);
assert.equal(verifyLicenseKey(annual.slice(0, -1) + (annual.endsWith("0") ? "1" : "0"), uuid).key, undefined);
assert.equal(verifyLicenseKey(keyFor(uuid, "1M", expires), uuid).key, undefined);
assert.equal(verifyLicenseKey(keyFor(uuid, "6M", expires), uuid).key, undefined);
assert.equal(verifyLicenseKey(keyFor(uuid, "1Y", now), uuid).key, undefined);
assert.equal(verifyLicenseKey(keyFor(uuid, "1Y", "NaN"), uuid).key, undefined);
console.log("Annual license, expiration, device ID and signature validation passed.");
