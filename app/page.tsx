import { PinGate } from "@/components/pin-gate";
import { SendFlow } from "@/components/send-flow";

export default function HomePage() {
  return (
    <PinGate>
      <SendFlow />
    </PinGate>
  );
}
