export function wrapSubmit(
  builtInSubmit: ((text: string) => void) | undefined,
  openSettings: () => void,
  clearEditor: () => void,
  recordHistory?: (text: string) => void,
): (text: string) => void {
  return (text: string) => {
    recordHistory?.(text);
    if (text.trim() === "/settings") {
      clearEditor();
      openSettings();
      return;
    }
    builtInSubmit?.(text);
  };
}
