import { useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, useIsPresent, type HTMLMotionProps } from "motion/react";
import * as m from "motion/react-m";
import { useMotionAllowed } from "../../lib/useMotionAllowed";

type DialogProps = Omit<HTMLMotionProps<"dialog">, "initial" | "animate" | "exit" | "transition">;

function NativeDialog({ onCancel, onClose, ...props }: DialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const isPresent = useIsPresent();
  const animated = useMotionAllowed();

  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (!element.open) element.showModal();
    return () => {
      if (element.open) element.close();
    };
  }, []);

  return createPortal(
    <m.dialog
      {...props}
      ref={dialog}
      data-closing={!isPresent || undefined}
      initial={animated ? { opacity: 0.6 } : false}
      animate={{ opacity: 1 }}
      exit={animated ? { opacity: 0, transition: { duration: 0.12, ease: "easeIn" } } : undefined}
      transition={{ duration: animated ? 0.18 : 0, ease: "easeOut" }}
      onCancel={event => {
        if (isPresent) onCancel?.(event);
        else event.preventDefault();
      }}
      onClose={event => {
        if (isPresent && !event.currentTarget.open) onClose?.(event);
      }}
      onClickCapture={event => {
        if (!isPresent) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
      onKeyDownCapture={event => {
        if (!isPresent) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
    />,
    document.body,
  );
}

export function DialogTransition({ isOpen, ...props }: DialogProps & { isOpen: boolean }) {
  return (
    <AnimatePresence propagate>
      {isOpen && <NativeDialog key="dialog" {...props} />}
    </AnimatePresence>
  );
}
