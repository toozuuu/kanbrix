import { Modal } from "../ui/Modal";
import { Command, FileText, Layout, Folder, Users, BarChart3 } from "lucide-react";

interface KeyboardShortcutsProps {
  isOpen: boolean;
  onClose: () => void;
}

export function KeyboardShortcuts({ isOpen, onClose }: KeyboardShortcutsProps) {
  
  const shortcuts = [
    { keys: ".", action: "Open Command Palette", icon: Command },
    { keys: "/", action: "Open Command Palette", icon: Command },
    { keys: "c", action: "Create new issue", icon: FileText },
    { keys: "l", action: "Assign the issue to yourself while editing", icon: FileText },
    { keys: "1 5", action: "Switch Board / List / Timeline / Calendar / Summary view", icon: Layout },
    { keys: "g k", action: "Go to Kanban Board", icon: Layout },
    { keys: "g b", action: "Go to Backlog & Sprints", icon: BarChart3 },
    { keys: "g p", action: "Go to Projects", icon: Folder },
    { keys: "g d", action: "Go to Dashboard", icon: BarChart3 },
    { keys: "g m", action: "Go to Team Members", icon: Users },
  ];

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={"Keyboard Shortcuts"} maxWidth="lg">
      <div className="grid gap-1.5 py-2">
        {shortcuts.map((shortcut) => {
          const Icon = shortcut.icon;
          return (
            <div
              key={`${shortcut.action}-${shortcut.keys}`}
              className="flex items-center gap-3 rounded-xl px-3 py-2.5 hover:bg-accent/60 transition-colors"
            >
              <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="min-w-0 flex-1 text-sm">{shortcut.action}</span>
              <div className="flex shrink-0 gap-1">
                {shortcut.keys.split(" ").map((key) => (
                  <kbd
                    key={`${shortcut.keys}-${key}`}
                    className="min-w-[1.5rem] text-center px-2 py-0.5 text-xs font-mono font-semibold bg-muted border border-border/60 rounded-md shadow-sm"
                  >
                    {key}
                  </kbd>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </Modal>
  );
}