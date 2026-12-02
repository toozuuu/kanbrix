import { version as appVersion } from "../../../package.json";
import { BackupSettings } from "../../components/system/BackupSettings";
import { useAuth } from "../../context/AuthContext";
import { SettingsPanel } from "./SettingsPanel";

/** System information and (for instance admins) backup controls. */
export function SystemSection({ active }: { active: boolean }) {
  const { user } = useAuth();

  return (
    <>
      <SettingsPanel title="System information">
        <dl className="grid gap-2 text-sm sm:grid-cols-2">
          {[
            ["Application version", appVersion],
            ["Backend runtime", "Rust (Axum + Tokio + SQLx)"],
            ["Frontend stack", "React 18 + Vite + Tailwind CSS"],
            ["License", "Non-Commercial (permission required for commercial use)"],
          ].map(([label, value]) => (
            <div
              key={label}
              className="rounded-lg border border-border/60 bg-secondary/20 px-3 py-2"
            >
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="mt-0.5 font-medium">{value}</dd>
            </div>
          ))}
        </dl>
      </SettingsPanel>
      {active && user?.can_manage_instance_backups ? (
        <SettingsPanel>
          <BackupSettings userId={user.id} />
        </SettingsPanel>
      ) : null}
    </>
  );
}
