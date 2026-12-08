// Fetch accepts a Blob on browsers without streaming request bodies. Build it
// from bounded parts so a native export never needs a whole-document JS string.
export function nativeJsonBlob(payload: Record<string, unknown>): Blob {
  const parts: Blob[] = [];
  let buffer = "";
  function emit(text: string) {
    buffer += text;
    if (buffer.length >= 64 * 1024) {
      parts.push(new Blob([buffer]));
      buffer = "";
    }
  }
  function write(value: unknown) {
    if (Array.isArray(value)) {
      emit("[");
      for (let i = 0; i < value.length; i++) {
        if (i) emit(",");
        write(value[i]);
      }
      emit("]");
    } else if (value !== null && typeof value === "object") {
      emit("{");
      let comma = false;
      for (const key of Object.keys(value)) {
        const item = (value as Record<string, unknown>)[key];
        if (item === undefined || typeof item === "function" || typeof item === "symbol") continue;
        if (comma) emit(",");
        emit(JSON.stringify(key) + ":");
        write(item);
        comma = true;
      }
      emit("}");
    } else {
      emit(JSON.stringify(value) ?? "null");
    }
  }
  write(payload);
  return new Blob([...parts, buffer], { type: "application/json" });
}
