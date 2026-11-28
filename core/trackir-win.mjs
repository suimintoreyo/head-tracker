// Windows の呼び出しだけをここに置く。共有メモリの中身は trackir.mjs が扱う。
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const INVALID_HANDLE = -1;
const HKCU = -2147483647; // 0x80000001 を Windows の定義と同じように符号付きで渡す。
const NOT_FOUND = 2, MORE_DATA = 234;

export function windowsTrackIR() {
  const koffi = require("koffi");
  const kernel = koffi.load("kernel32.dll");
  const registry = koffi.load("advapi32.dll");
  const createMapping = kernel.func("void * __stdcall CreateFileMappingW(intptr_t, void *, uint32_t, uint32_t, uint32_t, str16)");
  const mapView = kernel.func("void * __stdcall MapViewOfFile(void *, uint32_t, uint32_t, uint32_t, size_t)");
  const unmapView = kernel.func("int __stdcall UnmapViewOfFile(void *)");
  const createMutex = kernel.func("void * __stdcall CreateMutexW(void *, int, str16)");
  const wait = kernel.func("uint32_t __stdcall WaitForSingleObject(void *, uint32_t)");
  const release = kernel.func("int __stdcall ReleaseMutex(void *)");
  const close = kernel.func("int __stdcall CloseHandle(void *)");
  const openKey = registry.func("int32_t __stdcall RegOpenKeyExW(intptr_t, str16, uint32_t, uint32_t, _Out_ void **)");
  const createKey = registry.func("int32_t __stdcall RegCreateKeyExW(intptr_t, str16, uint32_t, void *, uint32_t, uint32_t, void *, _Out_ void **, void *)");
  const closeKey = registry.func("int32_t __stdcall RegCloseKey(void *)");
  const query = registry.func("int32_t __stdcall RegQueryValueExW(void *, str16, void *, _Out_ uint32_t *, void *, _Inout_ uint32_t *)");
  const set = registry.func("int32_t __stdcall RegSetValueExW(void *, str16, uint32_t, uint32_t, const void *, uint32_t)");
  const remove = registry.func("int32_t __stdcall RegDeleteValueW(void *, str16)");

  function checkRegistry(code) {
    if (code !== 0) throw new Error("TrackIR のレジストリを操作できません（Windows エラー " + code + "）");
  }

  return {
    openHeap(name, mutexName, size) {
      const mutex = createMutex(null, 0, mutexName);
      if (!mutex) throw new Error("TrackIR の書き込みを準備できません");
      let mapping, view;
      function closeHeap() {
        if (view) unmapView(view);
        if (mapping) close(mapping);
        close(mutex);
      }
      try {
        mapping = createMapping(INVALID_HANDLE, null, 0x04, 0, size, name); // 読み書きできる共有メモリ
        if (mapping) view = mapView(mapping, 0x02, 0, 0, size);
        if (!view) throw new Error("TrackIR の共有メモリを開けません");
      } catch (error) {
        closeHeap();
        throw error;
      }
      // Electron では外部メモリを ArrayBuffer にできないので、4 バイトずつ読み書きする。
      return {
        readInt: (offset) => koffi.decode(view, offset, "int32_t"),
        writeInt: (offset, value) => koffi.encode(view, offset, "int32_t", value),
        writeFloat: (offset, value) => koffi.encode(view, offset, "float", value),
        withLock(update, timeout = 0) {
          const result = wait(mutex, timeout);
          if (result === 258) return false; // ゲームが読んでいる間は、この回の書き込みを見送る。
          // 持ち主が異常終了した場合（0x80）も、この呼び出しで持ち主になる。
          if (result !== 0 && result !== 0x80) throw new Error("TrackIR の書き込みを始められません");
          try { update(); }
          finally { release(mutex); }
          return true;
        },
        close: closeHeap,
      };
    },
    readPath(key) {
      const handle = [null];
      const opened = openKey(HKCU, key, 0, 0x01, handle); // 値の読み取り
      if (opened === NOT_FOUND) return null;
      checkRegistry(opened);
      try {
        const type = [0], size = [0];
        let result = query(handle[0], "Path", null, type, null, size);
        while (result === 0 || result === MORE_DATA) {
          const data = Buffer.alloc(size[0]);
          result = query(handle[0], "Path", null, type, data, size);
          if (result === 0) return { type: type[0], data: data.subarray(0, size[0]) };
          if (result !== MORE_DATA) break;
        }
        if (result === NOT_FOUND) return null;
        checkRegistry(result);
      } finally { closeKey(handle[0]); }
    },
    writePath(key, value) {
      const handle = [null];
      const opened = value === null ? openKey(HKCU, key, 0, 0x02, handle) :
        createKey(HKCU, key, 0, null, 0, 0x02, null, handle, null); // 値の書き込み
      if (value === null && opened === NOT_FOUND) return;
      checkRegistry(opened);
      try {
        if (value === null) {
          const result = remove(handle[0], "Path");
          if (result !== NOT_FOUND) checkRegistry(result);
        } else {
          checkRegistry(set(handle[0], "Path", 0, value.type, value.data, value.data.length));
        }
      } finally { closeKey(handle[0]); }
    },
  };
}
