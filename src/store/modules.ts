import type { Database } from "bun:sqlite";
import type { Manifest } from "../base/types";

export type Version = { manifest: Manifest; code: string; author: string; checks: unknown };
type Stored = {
  manifest: string;
  code: string;
  author: string;
  checks: string;
  ver: number;
  at: number;
  hidden: number;
};

export function modules(db: Database, now: () => number) {
  const saveVersion = db.transaction(({ manifest, code, author, checks }: Version) => {
    const name = manifest.name;
    const { ver } = db.query<{ ver: number }, [string]>(
      "SELECT coalesce(max(ver),0)+1 AS ver FROM version WHERE name=?",
    ).get(name)!;
    db.query("INSERT INTO version VALUES(?,?,?,?,?,?,?)")
      .run(name, ver, JSON.stringify(manifest), code, author, JSON.stringify(checks), now());
    db.query("INSERT OR IGNORE INTO module_state(name) VALUES(?)").run(name);
    return ver;
  }).immediate;

  function moduleStates() {
    return db.query<{ name: string; stopped: number; errors: string }, []>(
      "SELECT name, stopped, errors FROM module_state ORDER BY rowid",
    ).all().map((row) => ({
      name: row.name,
      stopped: !!row.stopped,
      errors: JSON.parse(row.errors) as string[],
    }));
  }

  function setStopped(name: string, stopped: boolean) {
    db.query("UPDATE module_state SET stopped=? WHERE name=?").run(Number(stopped), name);
  }

  function setErrors(name: string, errors: string[]) {
    db.query("UPDATE module_state SET errors=? WHERE name=?").run(JSON.stringify(errors), name);
  }

  function setChecks(name: string, ver: number, checks: unknown) {
    db.query("UPDATE version SET checks=? WHERE name=? AND ver=?").run(JSON.stringify(checks), name, ver);
  }

  function versions(name: string) {
    return db.query<Stored, [string]>(`
      SELECT v.*, h.ver IS NOT NULL AS hidden FROM version v LEFT JOIN hidden h USING(name,ver)
      WHERE v.name=? ORDER BY v.ver`).all(name).map((r) => ({
      ver: r.ver,
      at: r.at,
      hidden: !!r.hidden,
      code: r.code,
      author: r.author,
      manifest: JSON.parse(r.manifest) as Manifest,
      checks: JSON.parse(r.checks) as unknown,
    }));
  }
  function recentVersions(name: string) {
    return db.query<Pick<Stored, "ver" | "at" | "checks" | "hidden">, [string]>(`
      SELECT v.ver, v.at, v.checks, h.ver IS NOT NULL AS hidden
      FROM version v LEFT JOIN hidden h USING(name,ver)
      WHERE v.name=? ORDER BY v.ver DESC LIMIT 20`).all(name)
      .map(r => ({ n: r.ver, at: r.at, checks: JSON.parse(r.checks) as unknown, hidden: !!r.hidden }));
  }
  function manifest(name: string, ver: number) {
    const row = db.query<{ manifest: string }, [string, number]>(
      "SELECT manifest FROM version WHERE name=? AND ver=?",
    ).get(name, ver);
    return row ? JSON.parse(row.manifest) as Manifest : undefined;
  }
  function published(name: string) {
    return db.query<{ manifest: string }, [string]>(`
      SELECT manifest FROM version WHERE name=?1 AND ver IN
        (SELECT active FROM module WHERE name=?1)`).all(name)
      .map(row => JSON.parse(row.manifest) as Manifest);
  }
  function active(name: string) {
    // 只从实际启用过的版本回退，草稿可能还没通过检查。
    return db.query<{ active: number }, [string, string]>(`
      SELECT active FROM module WHERE name=? AND active NOT IN
        (SELECT ver FROM hidden WHERE name=?) ORDER BY seq DESC LIMIT 1`).get(name, name)?.active ?? null;
  }
  const activate = db.transaction((name: string, ver: number) => {
    if (!db.query("SELECT 1 FROM version WHERE name=? AND ver=?").get(name, ver)) {
      throw new Error(`请先保存模块 ${name} 的第 ${ver} 版`);
    }
    db.query("DELETE FROM hidden WHERE name=? AND ver=?").run(name, ver);
    db.query("INSERT INTO module(name,active) VALUES(?,?)").run(name, ver);
  }).immediate;
  function hide(name: string, ver: number) {
    db.query("INSERT OR IGNORE INTO hidden VALUES(?,?)").run(name, ver);
  }
  function permit(name: string, host: string) {
    db.query("INSERT OR REPLACE INTO permit VALUES(?,?,?)").run(name, host, now());
  }
  function revoke(name: string, host: string) {
    db.query("DELETE FROM permit WHERE name=? AND host=?").run(name, host);
  }
  function permits(name: string) {
    return db.query<{ host: string; at: number }, [string]>("SELECT host,at FROM permit WHERE name=? ORDER BY host")
      .all(name);
  }
  return {
    saveVersion,
    moduleStates,
    setStopped,
    setErrors,
    setChecks,
    versions,
    recentVersions,
    published,
    manifest,
    active,
    activate,
    hide,
    permit,
    revoke,
    permits,
    grants: () => db.query<{name:string;host:string},[]>("SELECT name,host FROM permit ORDER BY name,host").all(),
  };
}
