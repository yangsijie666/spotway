import Image from "next/image";

interface BrandLogoProps {
  variant?: "horizontal" | "mark";
  className?: string;
  height?: number;
}

export function BrandLogo({
  variant = "horizontal",
  className = "",
  height = 36,
}: BrandLogoProps) {
  if (variant === "mark") {
    return (
      <span className={`inline-flex items-center ${className}`}>
        <Image
          src="/brand/logo-mark-light.svg"
          alt="SpotWay 踩点"
          width={height}
          height={height}
          className="block dark:hidden"
          priority
        />
        <Image
          src="/brand/logo-mark-dark.svg"
          alt="SpotWay 踩点"
          width={height}
          height={height}
          className="hidden dark:block"
          priority
        />
      </span>
    );
  }

  const width = Math.round((height * 272) / 84);

  return (
    <span className={`inline-flex items-center ${className}`}>
      <Image
        src="/brand/logo-horizontal-light.svg"
        alt="SpotWay 踩点"
        width={width}
        height={height}
        className="block dark:hidden"
        priority
      />
      <Image
        src="/brand/logo-horizontal-dark.svg"
        alt="SpotWay 踩点"
        width={width}
        height={height}
        className="hidden dark:block"
        priority
      />
    </span>
  );
}
