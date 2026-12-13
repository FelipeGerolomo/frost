const MAC_SYMBOLS: Record<string, string> = {
    CommandOrControl: "⌘",
    CmdOrCtrl: "⌘",
    Command: "⌘",
    Cmd: "⌘",
    Control: "⌃",
    Ctrl: "⌃",
    Option: "⌥",
    Alt: "⌥",
    Shift: "⇧",
    Super: "⌘",
    Meta: "⌘",
};

// Keep in sync with fmtHotkey() in dashboard.html.
export function formatHotkey(accelerator: string): string {
    return String(accelerator || "")
        .split("+")
        .map((part) => MAC_SYMBOLS[part] ?? part)
        .join("");
}
