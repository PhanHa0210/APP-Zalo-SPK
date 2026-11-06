import Image from "next/image";

export function ClinicHeader() {
  return (
    <header className="mb-6 flex justify-center">
      <Image
        src="/logo-tag.png"
        alt="Sản phụ khoa Màu Hồng"
        width={1837}
        height={347}
        priority
        className="h-16 w-auto max-w-full object-contain"
        style={{ width: "auto", height: "4rem" }}
      />
    </header>
  );
}
