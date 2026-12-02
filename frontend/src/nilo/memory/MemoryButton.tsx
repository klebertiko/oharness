"use client";
import { useState } from "react";
import { Button, Sheet } from "@/components/ui";
import { tr } from "@/i18n/store";
import { MemoryScreen } from "./MemoryScreen";

/** Opens what Nilo remembers, from the chat's run settings. */
export function MemoryButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
        {tr("nilo.memory.title")}
      </Button>
      <Sheet open={open} onOpenChange={setOpen} title={tr("nilo.memory.title")} showClose className="w-[min(560px,calc(100vw-24px))]">
        <div className="overflow-y-auto p-3">{open ? <MemoryScreen /> : null}</div>
      </Sheet>
    </>
  );
}
