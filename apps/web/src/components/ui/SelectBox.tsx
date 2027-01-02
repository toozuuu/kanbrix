import { Children, forwardRef, isValidElement, type ReactNode, type SelectHTMLAttributes } from "react";
import { ChevronDown } from "lucide-react";

interface SelectBoxProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, "size"> {
  fullWidth?: boolean;
  size?: "sm" | "md";
  unavailableLabel?: string;
  labelClassName?: string;
}

function textContent(node: ReactNode): string {
  return Children.toArray(node)
    .map(child => {
      if (typeof child === "string" || typeof child === "number") return String(child);
      if (isValidElement<{ children?: ReactNode }>(child)) return textContent(child.props.children);
      return "";
    })
    .join("");
}

function findOptionLabel(children: ReactNode, value: string): string | null {
  for (const child of Children.toArray(children)) {
    if (!isValidElement<{ value?: unknown; children?: ReactNode }>(child)) continue;
    if (child.type === "option") {
      const label = textContent(child.props.children);
      const optionValue = child.props.value ?? label;
      if (String(optionValue) === value) return label;
    } else {
      const nested = findOptionLabel(child.props.children, value);
      if (nested !== null) return nested;
    }
  }
  return null;
}

export const SelectBox = forwardRef<HTMLSelectElement, SelectBoxProps>(
  function SelectBox({ fullWidth, size = "md", unavailableLabel, labelClassName, className, children, ...props }, ref) {
    const value = props.value;
    const isControlledSingle = value != null && !Array.isArray(value) && !props.multiple;
    const matchedLabel = isControlledSingle ? findOptionLabel(children, String(value)) : null;
    const missingValue = isControlledSingle && matchedLabel === null;
    const fallbackLabel = unavailableLabel ?? (value === "" ? "Choose an option" : "Selection unavailable");
    const hasCustomOverlay = Boolean(className?.includes("sidebar-project-control"));
    const displayLabel = isControlledSingle && !hasCustomOverlay ? (matchedLabel ?? fallbackLabel) : null;
    const selectClassName = displayLabel !== null
      ? (className ? `${className} select-box-has-overlay` : "select-box-has-overlay")
      : className;
    const wrapperClassName = [
      "select-box",
      fullWidth ? "select-box-wide" : "",
      size === "sm" ? "select-box-sm" : "",
    ].filter(Boolean).join(" ");

    return (
      <span className={wrapperClassName}>
        <select {...props} ref={ref} className={selectClassName}>
          {missingValue && <option value={value} disabled>{fallbackLabel}</option>}
          {children}
        </select>
        {displayLabel !== null && (
          <span aria-hidden="true" className={labelClassName ? `select-box-value ${labelClassName}` : "select-box-value"}>
            {displayLabel}
          </span>
        )}
        <ChevronDown aria-hidden="true" size={size === "sm" ? 13 : 15} className="select-box-arrow transition-transform duration-150" />
      </span>
    );
  }
);
