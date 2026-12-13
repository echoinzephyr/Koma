import test from "node:test";
import assert from "node:assert/strict";
import { DriveDiscovery } from "../src/store/driveDiscovery.ts";

const drive = (letter, detail = {}) => ({
  letter: letter + ":",
  mountPath: letter + ":/",
  probing: true,
  isSonyCard: false,
  isRemovable: false,
  hasDcim: false,
  ...detail,
});

test("keeps the first confirmed startup card, including events before the list reply", () => {
  const discovery = new DriveDiscovery();
  discovery.probe({ epoch: 1, drive: drive("E", { probing: false, isRemovable: true, hasDcim: true }) });
  discovery.probe({ epoch: 1, drive: drive("F", { probing: false, isSonyCard: true }) });
  assert.equal(discovery.probe({ epoch: 1 }), undefined);
  discovery.start(1, [drive("F"), drive("E")]);
  assert.equal(discovery.takeStartupPath("autoSonyCard"), "E:/");
  assert.equal(discovery.takeStartupPath("autoSonyCard"), undefined);
});

test("manual selection wins over late results; obsolete results are ignored", () => {
  const discovery = new DriveDiscovery();
  discovery.start(1, [drive("E")]);
  discovery.sourceChosen();
  const [result] = discovery.probe({ epoch: 1, drive: drive("E", { probing: false, isSonyCard: true }) });
  assert.equal(result.isSonyCard, true);
  assert.equal(discovery.takeStartupPath("autoSonyCard"), undefined);
  discovery.start(2, [drive("E")]);
  assert.equal(discovery.probe({ epoch: 1, drive: result }), undefined);
});

test("timeout completes startup without opening an unconfirmed source", () => {
  const discovery = new DriveDiscovery();
  discovery.start(1, [drive("E")]);
  discovery.probe({ epoch: 1, drive: drive("E", { probing: false, probeTimedOut: true, isRemovable: true }) });
  discovery.probe({ epoch: 1 });
  discovery.start(2, [drive("E")]);
  discovery.probe({ epoch: 2, drive: drive("E", { probing: false, isSonyCard: true }) });
  assert.equal(discovery.takeStartupPath("autoSonyCard"), undefined);
});

test("portable ejectable drives rank ahead of internal fixed disks without triggering autoSonyCard", () => {
  const discovery = new DriveDiscovery();
  const initial = discovery.start(1, [
    drive("C", { probing: false, canEject: false }),
    drive("F", { probing: false, isRemovable: false, canEject: true }),
    drive("E", { probing: false, isSonyCard: true, canEject: true }),
  ]);
  assert.deepEqual(
    initial.map((d) => d.letter),
    ["E:", "F:", "C:"],
  );
  discovery.probe({
    epoch: 1,
    drive: drive("F", { probing: false, isRemovable: false, canEject: true }),
  });
  assert.equal(discovery.takeStartupPath("autoSonyCard"), undefined);
});

test("nikon camera cards rank first and trigger autoSonyCard startup behavior", () => {
  const discovery = new DriveDiscovery();
  const initial = discovery.start(1, [
    drive("C", { probing: false, canEject: false }),
    drive("F", { probing: false, isRemovable: true, canEject: true }),
    drive("G", {
      probing: false,
      isSonyCard: false,
      cameraBrand: "nikon",
      cameraBadge: "NIKON",
      cardBadgeLabel: "NIKON CFx",
      isRemovable: true,
      hasDcim: true,
      canEject: true,
    }),
  ]);
  assert.deepEqual(
    initial.map((d) => d.letter),
    ["G:", "F:", "C:"],
  );
  discovery.probe({
    epoch: 1,
    drive: drive("G", {
      probing: false,
      isSonyCard: false,
      cameraBrand: "nikon",
      cameraBadge: "NIKON",
      isRemovable: true,
      hasDcim: true,
    }),
  });
  assert.equal(discovery.takeStartupPath("autoSonyCard"), "G:/");
});
