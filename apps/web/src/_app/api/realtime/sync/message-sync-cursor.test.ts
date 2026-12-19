import { describe, expect, it } from "vitest";

import {
  createMessageSyncCursor,
  registerMessageChange,
  confirmMessageChanges,
} from "./message-sync-cursor";

describe("messageSyncCursor", () => {
  it("создаёт курсор на основании серверного снимка", () => {
    const cursor = createMessageSyncCursor("5");

    expect(cursor.lastChangeSeq).toBe(BigInt(5));
    expect(cursor.pendingChangeSeqs.size).toBe(0);
  });

  it("учитывает первое изменение пустой переписки", () => {
    const cursor = createMessageSyncCursor("0");

    registerMessageChange(cursor, "1");

    expect(cursor.lastChangeSeq).toBe(BigInt(1));
    expect(cursor.pendingChangeSeqs.size).toBe(0);
  });

  it("последовательно продвигает курсор без пропусков", () => {
    const cursor = createMessageSyncCursor("5");

    registerMessageChange(cursor, "6");
    registerMessageChange(cursor, "7");

    expect(cursor.lastChangeSeq).toBe(BigInt(7));
    expect(cursor.pendingChangeSeqs.size).toBe(0);
  });

  it("не продвигает курсор до устранения пропуска", () => {
    const cursor = createMessageSyncCursor("5");

    registerMessageChange(cursor, "7");
    registerMessageChange(cursor, "9");

    expect(cursor.lastChangeSeq).toBe(BigInt(5));
    expect(cursor.pendingChangeSeqs).toEqual(new Set([BigInt(7), BigInt(9)]));

    registerMessageChange(cursor, "6");

    expect(cursor.lastChangeSeq).toBe(BigInt(7));
    expect(cursor.pendingChangeSeqs).toEqual(new Set([BigInt(9)]));

    registerMessageChange(cursor, "8");

    expect(cursor.lastChangeSeq).toBe(BigInt(9));
    expect(cursor.pendingChangeSeqs.size).toBe(0);
  });

  it("игнорирует повторные и устаревшие изменения", () => {
    const cursor = createMessageSyncCursor("5");

    registerMessageChange(cursor, "4");
    registerMessageChange(cursor, "5");
    registerMessageChange(cursor, "7");
    registerMessageChange(cursor, "7");

    expect(cursor.lastChangeSeq).toBe(BigInt(5));
    expect(cursor.pendingChangeSeqs).toEqual(new Set([BigInt(7)]));

    registerMessageChange(cursor, "6");
    registerMessageChange(cursor, "7");

    expect(cursor.lastChangeSeq).toBe(BigInt(7));
    expect(cursor.pendingChangeSeqs.size).toBe(0);
  });

  it("устраняет пропуски на основании серверного снимка", () => {
    const cursor = createMessageSyncCursor("5");

    registerMessageChange(cursor, "7");
    registerMessageChange(cursor, "10");

    confirmMessageChanges(cursor, "8");

    expect(cursor.lastChangeSeq).toBe(BigInt(8));
    expect(cursor.pendingChangeSeqs).toEqual(new Set([BigInt(10)]));
  });

  it("учитывает изменения, полученные после серверного снимка", () => {
    const cursor = createMessageSyncCursor("5");

    registerMessageChange(cursor, "9");
    registerMessageChange(cursor, "10");

    confirmMessageChanges(cursor, "8");

    expect(cursor.lastChangeSeq).toBe(BigInt(10));
    expect(cursor.pendingChangeSeqs.size).toBe(0);
  });

  it("не откатывает курсор при получении устаревшего снимка", () => {
    const cursor = createMessageSyncCursor("5");

    registerMessageChange(cursor, "6");
    registerMessageChange(cursor, "8");

    confirmMessageChanges(cursor, "5");

    expect(cursor.lastChangeSeq).toBe(BigInt(6));
    expect(cursor.pendingChangeSeqs).toEqual(new Set([BigInt(8)]));
  });

  it("корректно обрабатывает номера больше MAX_SAFE_INTEGER", () => {
    const cursor = createMessageSyncCursor("9007199254740991");

    registerMessageChange(cursor, "9007199254740993");

    expect(cursor.lastChangeSeq).toBe(BigInt("9007199254740991"));

    registerMessageChange(cursor, "9007199254740992");

    expect(cursor.lastChangeSeq).toBe(BigInt("9007199254740993"));

    expect(cursor.pendingChangeSeqs.size).toBe(0);
  });
});
