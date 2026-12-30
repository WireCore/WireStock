import Storage from 'expo-sqlite/kv-store';

/// Device key-value storage (SQLite) for settings and the query cache. Never
/// for the token: that lives in expo-secure-store.
export const storage = Storage;

/// The server chosen in the settings.
export const SERVER_KEY = 'wirestock.server';
/// The signed-in account; part of the cache buster.
export const ACCOUNT_KEY = 'wirestock.account';
/// The account and server that switched server messages on, on this device; stays
/// after signing out, so a tap on an old message is told apart (`push.ts`).
export const PUSH_KEY = 'wirestock.push';
/// The lists of the scan mode (`scanList.ts`), followed by their owner (`scanKey`).
export const SCAN_KEY = 'wirestock.scan';
