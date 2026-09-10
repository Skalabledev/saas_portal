"use client";

import { useId, useRef, useState } from "react";

import { Input, FieldLabel, FieldHint } from "@/components/ui/field";
import { Button } from "@/components/ui/button";

// The password is generated in the browser and shown in a normal text field, so
// the administrator leaves with a value they can actually copy.
//
// Generating here rather than on the server is the point: a server-generated
// password has to travel back somehow -- through a redirect URL, a flash cookie,
// a rendered page -- and every one of those routes writes a live credential
// somewhere it does not belong. This way the only copy in transit is the form
// POST that sets it.
const ALPHABET = "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function generate(length = 20): string {
  const bytes = new Uint32Array(length);
  crypto.getRandomValues(bytes);
  // Rejection-free and unbiased enough at this alphabet size; the modulo skew
  // over 2^32 is far below anything that matters for a 20-character secret.
  return Array.from(bytes, (n) => ALPHABET[n % ALPHABET.length]).join("");
}

export function PasswordField({
  label = "Password",
  hint,
  name = "password",
  required,
}: {
  label?: string;
  hint?: React.ReactNode;
  name?: string;
  required?: boolean;
}) {
  const id = useId();
  const ref = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState(false);

  function fill() {
    const value = generate();
    if (ref.current) {
      ref.current.value = value;
      // Let the browser know the field changed, so validation and any
      // uncontrolled-form bookkeeping keep up.
      ref.current.dispatchEvent(new Event("input", { bubbles: true }));
    }
    setCopied(false);
  }

  async function copy() {
    const value = ref.current?.value ?? "";
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      // Clipboard access can be refused; the value is visible on screen anyway.
      setCopied(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <FieldLabel>{label}</FieldLabel>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          ref={ref}
          id={id}
          name={name}
          type="text"
          autoComplete="new-password"
          spellCheck={false}
          required={required}
          className="min-w-[16rem] flex-1 font-mono text-[13px]"
        />
        <Button type="button" variant="ghost" size="sm" onClick={fill}>
          Generate
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={copy}>
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
      {hint ? <FieldHint>{hint}</FieldHint> : null}
    </div>
  );
}
