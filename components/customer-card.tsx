"use client";

import { useEffect, useState } from "react";
import { Pencil } from "lucide-react";
import { post, type ApiError } from "@/components/api";
import { useSession } from "@/components/pin-gate";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { displayPhone } from "@/lib/phone";

export type Customer = { name: string; customerCode: string; phone: string };

export function CustomerCard({
  customer,
  note,
  onUpdated,
  sticky = true,
}: {
  customer: Customer;
  note?: string;
  onUpdated?: (customer: Customer) => void;
  sticky?: boolean;
}) {
  const { pin, logout } = useSession();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(customer.name);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setName(customer.name);
  }, [customer.name]);

  async function save() {
    if (!onUpdated || saving) return;
    const trimmed = name.replace(/\s+/g, " ").trim();
    if (trimmed.length < 1 || trimmed.length > 30) {
      setError("Tên khách từ 1 đến 30 ký tự");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const payload = await post<{ customer: Customer }>("/api/customers/name", {
        pin,
        phone: customer.phone,
        name: trimmed,
      });
      onUpdated(payload.customer);
      setEditing(false);
    } catch (caught) {
      const reason = caught as ApiError;
      if (reason.code === "PIN") logout();
      else setError(reason.message || "Không sửa được tên");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card data-customer-card className={sticky ? "sticky top-[max(0.5rem,env(safe-area-inset-top))] z-10 shadow-md lg:top-[max(1.25rem,env(safe-area-inset-top))]" : "relative shadow-md"}>
      <CardContent className="space-y-1 pt-4 pr-12">
        {onUpdated && editing ? (
          <div className="space-y-2">
            <Input
              aria-label="Tên khách"
              maxLength={30}
              value={name}
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void save();
                }
              }}
            />
            <Button className="w-full" size="sm" type="button" disabled={saving} onClick={save}>
              {saving ? "Đang lưu..." : "Lưu tên"}
            </Button>
          </div>
        ) : (
          <p className="text-lg font-semibold">{customer.name}</p>
        )}
        <p className="text-sm">{customer.customerCode}</p>
        <p className="text-sm text-muted-foreground">{displayPhone(customer.phone)}</p>
        {note && !editing ? <p className="text-sm text-muted-foreground">{note}</p> : null}
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
      </CardContent>
      {onUpdated ? <button
        type="button"
        className="absolute right-2 top-2 flex size-9 items-center justify-center rounded-full bg-primary text-primary-foreground"
        aria-label={editing ? "Hủy sửa tên" : "Sửa tên khách"}
        onClick={() => {
          setError("");
          setName(customer.name);
          setEditing((value) => !value);
        }}
      >
        {editing ? <span className="text-lg leading-none">×</span> : <Pencil className="size-4" />}
      </button> : null}
    </Card>
  );
}
