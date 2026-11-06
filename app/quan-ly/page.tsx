import { BalanceManager } from "@/components/balance-manager";
import { PinGate } from "@/components/pin-gate";

export default function BalancePage() {
  return (
    <PinGate>
      <BalanceManager />
    </PinGate>
  );
}
