export function wrapSubmit(
  builtInSubmit: ((text: string) => void) | undefined,
  openSettings: () => void,
  clearEditor: () => void,
  recordHistory?: (text: string) => void,
): (text: string) => void {
  return (text: string) => {
    if (text === "/settings" || text === "/harness-settings") {
      clearEditor?.();
      openSettings?.();
      return;
    }
    recordHistory?.(text);
    builtInSubmit?.(text);
  };
}
