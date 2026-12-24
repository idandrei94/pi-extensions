export function wrapSubmit(
  builtInSubmit: ((text: string) => void) | undefined,
  openSettings: () => void,
  clearEditor: () => void,
): (text: string) => void {
  return (text: string) => {
    if (text.trim() === "/settings") {
      clearEditor();
      openSettings();
      return;
    }
    builtInSubmit?.(text);
  };
}
