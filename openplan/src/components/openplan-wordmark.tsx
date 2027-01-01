import Image from "next/image";
import Link from "next/link";
import mark from "@/app/icon.svg";

export function OpenPlanWordmark() {
  return (
    <Link href="/" className="inline-flex w-fit items-center gap-2.5 rounded-sm font-display text-2xl font-bold tracking-tight text-foreground">
      <Image src={mark} width={36} height={36} alt="" unoptimized />
      OpenPlan
    </Link>
  );
}
