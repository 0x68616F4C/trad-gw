// 表结构一改就加一，旧格式只拒绝不迁移。
export const format = 7;

export const schema = `
PRAGMA journal_mode=WAL;
PRAGMA synchronous=NORMAL;
CREATE TABLE IF NOT EXISTS feed(
  id INTEGER PRIMARY KEY, key TEXT UNIQUE NOT NULL, keep INTEGER DEFAULT 0, pending INTEGER DEFAULT 0, fields TEXT NOT NULL DEFAULT '[]'
);
CREATE TABLE IF NOT EXISTS fact(
  feed INTEGER, at INTEGER, id TEXT, ver INTEGER, rev INTEGER,
  known INTEGER, got INTEGER, v TEXT, holes TEXT,
  PRIMARY KEY(feed,at,id,ver,rev)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS pack(
  seq INTEGER PRIMARY KEY, feed INTEGER, lo INTEGER, first TEXT, hi INTEGER, last TEXT, data BLOB NOT NULL
);
CREATE INDEX IF NOT EXISTS pack_end ON pack(feed,hi,last,lo);
CREATE INDEX IF NOT EXISTS pack_start ON pack(feed,lo,first,hi);
CREATE TABLE IF NOT EXISTS receipt(id INTEGER PRIMARY KEY, got INTEGER);
CREATE TABLE IF NOT EXISTS cover(feed INTEGER, ver INTEGER, start INTEGER, end INTEGER);
CREATE INDEX IF NOT EXISTS by_end ON cover(feed,end,start,ver);
CREATE INDEX IF NOT EXISTS by_version ON cover(feed,ver,end,start);
CREATE TABLE IF NOT EXISTS module(seq INTEGER PRIMARY KEY, name TEXT, active INTEGER);
CREATE TABLE IF NOT EXISTS module_state(
  name TEXT PRIMARY KEY, stopped INTEGER NOT NULL DEFAULT 0, errors TEXT NOT NULL DEFAULT '[]'
);
CREATE TABLE IF NOT EXISTS version(
  name TEXT, ver INTEGER, manifest TEXT, code TEXT, author TEXT, checks TEXT, at INTEGER,
  PRIMARY KEY(name,ver)
);
CREATE TABLE IF NOT EXISTS hidden(name TEXT, ver INTEGER, PRIMARY KEY(name,ver));
CREATE TABLE IF NOT EXISTS permit(name TEXT, host TEXT, at INTEGER, PRIMARY KEY(name,host));
CREATE TABLE IF NOT EXISTS setting(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS block(id TEXT PRIMARY KEY, page TEXT, menu TEXT);
CREATE TABLE IF NOT EXISTS pick(id TEXT PRIMARY KEY, feed TEXT, start INTEGER, end INTEGER);
CREATE TABLE IF NOT EXISTS mark(id INTEGER PRIMARY KEY, feed TEXT, at INTEGER, text TEXT, session TEXT, shown TEXT, family TEXT);
CREATE TABLE IF NOT EXISTS idea(seq INTEGER PRIMARY KEY, block TEXT, menu TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idea_block ON idea(block);
CREATE TABLE IF NOT EXISTS event(seq INTEGER PRIMARY KEY, who TEXT, at INTEGER, action TEXT, machine INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS mark_family ON mark(family,at);
CREATE INDEX IF NOT EXISTS event_age ON event(at) WHERE machine=1;
`;
