import type { DriveInfo, StartupBehavior } from "../types/media";

type ProbeEvent = { epoch: number; drive?: DriveInfo };

function isCameraCard(drive: DriveInfo): boolean {
  return Boolean(drive.cameraBrand || drive.isSonyCard);
}

function rank(drive: DriveInfo): number {
  return isCameraCard(drive)
    ? 0
    : drive.isRemovable || drive.hasDcim || drive.canEject
      ? 1
      : 2;
}

function compareDrives(a: DriveInfo, b: DriveInfo): number {
  return rank(a) - rank(b) || a.letter.localeCompare(b.letter);
}

export class DriveDiscovery {
  private epoch = 0;
  private drives: DriveInfo[] = [];
  private early: ProbeEvent[] = [];
  private startupEpoch: number | undefined;
  private candidate: string | undefined;
  private startupFinished = false;

  start(epoch: number, drives: DriveInfo[]): DriveInfo[] {
    this.epoch = epoch;
    this.startupEpoch ??= epoch;
    this.drives = [...drives].sort(compareDrives);
    const early = this.early;
    this.early = [];
    for (const event of early) this.probe(event);
    return this.drives;
  }

  probe(event: ProbeEvent): DriveInfo[] | undefined {
    if (event.epoch < this.epoch) return;
    if (event.epoch > this.epoch) {
      this.early.push(event);
      return;
    }

    const { drive } = event;
    if (!drive) {
      if (this.startupEpoch === event.epoch && !this.candidate) {
        this.sourceChosen();
      }
      return;
    }
    if (
      !this.startupFinished &&
      this.startupEpoch === event.epoch &&
      !this.candidate &&
      !drive.probing &&
      !drive.probeTimedOut &&
      (isCameraCard(drive) || (drive.isRemovable && drive.hasDcim))
    ) {
      this.candidate = drive.mountPath;
    }
    this.drives = this.drives
      .map((item) => (item.mountPath === drive.mountPath ? drive : item))
      .sort(compareDrives);
    return this.drives;
  }

  sourceChosen(): void {
    this.startupFinished = true;
    this.candidate = undefined;
  }

  takeStartupPath(behavior: StartupBehavior): string | undefined {
    if (this.startupFinished || behavior !== "autoSonyCard" || !this.candidate) return;
    const path = this.candidate;
    this.sourceChosen();
    return path;
  }
}

