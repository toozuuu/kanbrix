import { useRef, useState } from "react";
import { useAuth } from "../../context/AuthContext";
import { api } from "../../lib/api";
import { Avatar } from "../../components/ui/Avatar";
import { AvatarCropModal } from "../../components/ui/AvatarCropModal";
import { Button } from "../../components/ui/Button";
import { useToast } from "../../components/ui/Toast";
import { SettingsPanel } from "./SettingsPanel";

/** "Your account" card: name, email, and profile photo management. */
export function AccountProfilePanel() {
  const { user, refreshUser } = useAuth();
  const { toast } = useToast();
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [pendingProfileAvatar, setPendingProfileAvatar] = useState<File | null>(null);

  return (
    <>
      <SettingsPanel title="Your account">
        <div className="flex flex-wrap items-center gap-3">
          <Avatar
            name={user?.name || "You"}
            src={user?.avatar_url}
            size="lg"
            className="h-12 w-12 text-sm"
          />
          <div className="min-w-0 flex-1 space-y-2">
            <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
              <div className="min-w-0">
                <dt className="text-xs text-muted-foreground">Name</dt>
                <dd className="truncate font-medium">{user?.name}</dd>
              </div>
              <div className="min-w-0">
                <dt className="text-xs text-muted-foreground">Email</dt>
                <dd className="truncate">{user?.email}</dd>
              </div>
            </dl>
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={avatarInputRef}
                type="file"
                accept="image/png,image/jpeg,image/gif,image/webp"
                className="sr-only"
                onChange={e => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (!file) return;
                  setPendingProfileAvatar(file);
                }}
              />
              <Button
                type="button"
                size="xs"
                variant="secondary"
                isLoading={avatarBusy}
                onClick={() => avatarInputRef.current?.click()}
              >
                Change photo
              </Button>
              {user?.avatar_url ? (
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={avatarBusy}
                  onClick={async () => {
                    setAvatarBusy(true);
                    try {
                      await api.auth.removeAvatar();
                      await refreshUser();
                      toast("Avatar removed", "success");
                    } catch (err: any) {
                      toast(err.message || "Could not remove avatar", "error");
                    } finally {
                      setAvatarBusy(false);
                    }
                  }}
                >
                  Remove
                </Button>
              ) : null}
              <span className="text-[11px] text-muted-foreground">
                PNG, JPEG, GIF, or WebP · 2 MiB max
              </span>
            </div>
          </div>
        </div>
      </SettingsPanel>
      <AvatarCropModal
        file={pendingProfileAvatar}
        shape="circle"
        title="Crop profile photo"
        busy={avatarBusy}
        onClose={() => setPendingProfileAvatar(null)}
        onConfirm={async (croppedFile) => {
          setAvatarBusy(true);
          try {
            await api.auth.uploadAvatar(croppedFile);
            await refreshUser();
            setPendingProfileAvatar(null);
            toast("Avatar updated", "success");
          } catch (err: any) {
            toast(err.message || "Could not update avatar", "error");
          } finally {
            setAvatarBusy(false);
          }
        }}
      />
    </>
  );
}
