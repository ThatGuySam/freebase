import { type KeyboardEvent, useState, useRef } from "react";
import { Chip } from "../primitives/Chip";
import styles from "./InputTags.module.css";

export interface InputTagsProps {
  /** Uncontrolled initial tags. */
  tags?: string[];
  /** Controlled tags list. */
  value?: string[];
  placeholder?: string;
  small?: boolean;
  ariaLabel?: string;
  onChange?: (tags: string[]) => void;
}

export function InputTags({
  tags: initialTags = [],
  value,
  placeholder = "Add tag…",
  small = false,
  ariaLabel,
  onChange,
}: InputTagsProps) {
  const [internalTags, setInternalTags] = useState(initialTags);
  const [inputValue, setInputValue] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  const isControlled = value !== undefined;
  const tags = isControlled ? value : internalTags;

  const commitTags = (next: string[]) => {
    if (!isControlled) {
      setInternalTags(next);
    }
    onChange?.(next);
  };

  const addTagsFromText = (raw: string) => {
    const parts = raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length === 0) {
      setInputValue("");
      return;
    }
    const next = [...tags];
    let changed = false;
    for (const part of parts) {
      if (!next.includes(part)) {
        next.push(part);
        changed = true;
      }
    }
    if (changed) {
      commitTags(next);
    }
    setInputValue("");
  };

  const removeTag = (tag: string) => {
    commitTags(tags.filter((t) => t !== tag));
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      addTagsFromText(inputValue);
    } else if (e.key === "Backspace" && inputValue === "" && tags.length > 0) {
      removeTag(tags[tags.length - 1]);
    }
  };

  const handleInputChange = (nextRaw: string) => {
    if (nextRaw.includes(",")) {
      const segments = nextRaw.split(",");
      const remainder = segments.pop() ?? "";
      addTagsFromText(segments.join(","));
      setInputValue(remainder);
      return;
    }
    setInputValue(nextRaw);
  };

  return (
    <div
      className={`${styles.wrapper} ${small ? styles.small : ""}`}
      onClick={() => inputRef.current?.focus()}
    >
      {tags.map((tag) => (
        <Chip key={tag} label={tag} small onClose={() => removeTag(tag)} />
      ))}
      <input
        ref={inputRef}
        className={`${styles.input} ${small ? styles.inputSmall : ""}`}
        value={inputValue}
        placeholder={tags.length === 0 ? placeholder : ""}
        aria-label={ariaLabel}
        onChange={(e) => handleInputChange(e.target.value)}
        onKeyDown={handleKeyDown}
        onBlur={() => {
          if (inputValue.trim().length > 0) {
            addTagsFromText(inputValue);
          }
        }}
      />
    </div>
  );
}
