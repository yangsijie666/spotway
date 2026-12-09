import React from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import { BrandLogo } from "@/components/BrandLogo";
import { TravelerAvatar } from "@/features/auth/TravelerAvatar";

describe("BrandLogo", () => {
  it("renders unclipped viewBox 0 0 248 96 bilingual M1-C lockup in auto tone (light + dark)", () => {
    const { container } = render(<BrandLogo height={52} />);
    const svgs = container.querySelectorAll('svg[viewBox="0 0 248 96"]');
    expect(svgs).toHaveLength(2);
    expect(svgs[0].getAttribute("class")).toContain("dark:hidden");
    expect(svgs[1].getAttribute("class")).toContain("dark:block");
    expect(svgs[0].textContent).toContain("SpotWay");
    expect(svgs[0].textContent).toContain("标点旅行");
  });

  it("renders single on-dark SVG lockup when tone='on-dark'", () => {
    const { container } = render(<BrandLogo tone="on-dark" height={60} />);
    const svgs = container.querySelectorAll('svg[viewBox="0 0 248 96"]');
    expect(svgs).toHaveLength(1);
    expect(svgs[0].innerHTML).toContain("#FFFFFF");
    expect(svgs[0].innerHTML).toContain("#E85D3F");
    expect(svgs[0].textContent).toContain("标点旅行");
  });

  it("preserves non-horizontal variants without breaking existing callers", () => {
    const { container } = render(<BrandLogo variant="mark" height={32} />);
    const imgs = container.querySelectorAll("img");
    expect(imgs.length).toBeGreaterThanOrEqual(1);
  });

  it("uses CSS variable height instead of inline style.height so responsive CSS classes like sw-brand-horizontal-svg can override on mobile", () => {
    const { container } = render(
      <BrandLogo variant="horizontal" height={46} className="sw-brand-horizontal-svg" />,
    );
    const wrapper = container.firstElementChild as HTMLElement | null;
    expect(wrapper).not.toBeNull();
    expect(wrapper?.className).toContain("sw-brand-wordmark");
    expect(wrapper?.className).toContain("sw-brand-horizontal-svg");
    expect(wrapper?.style.height).toBe("");
    expect(wrapper?.style.getPropertyValue("--sw-brand-logo-h")).toBe("46px");

    const { container: darkContainer } = render(
      <BrandLogo tone="on-dark" height={60} />,
    );
    const darkWrapper = darkContainer.firstElementChild as HTMLElement | null;
    expect(darkWrapper?.className).toContain("sw-brand-wordmark");
    expect(darkWrapper?.style.height).toBe("");
    expect(darkWrapper?.style.getPropertyValue("--sw-brand-logo-h")).toBe("60px");
  });
});

describe("TravelerAvatar", () => {
  it("renders real avatar image when avatarUrl is provided and falls back to initial monogram on image error", () => {
    const { container } = render(
      <TravelerAvatar
        displayName="林屿"
        avatarUrl="https://avatars.githubusercontent.com/u/10001"
        size={36}
      />,
    );

    const img = container.querySelector("img");
    expect(img).not.toBeNull();
    expect(img?.getAttribute("src")).toBe("https://avatars.githubusercontent.com/u/10001");
    // Coral outer ring present
    expect(container.innerHTML).toContain("#E85D3F");

    // Simulate broken avatar URL -> degrades gracefully to warm-paper initial monogram
    fireEvent.error(img!);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("svg text")?.textContent).toBe("林");
  });

  it("renders warm-paper initial monogram directly when avatarUrl is empty or whitespace", () => {
    const { container, rerender } = render(
      <TravelerAvatar displayName="陈未" avatarUrl="" size={36} />,
    );
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("svg text")?.textContent).toBe("陈");
    expect(container.innerHTML).toContain("#E85D3F");

    rerender(<TravelerAvatar displayName="   " avatarUrl={null} size={36} />);
    expect(container.querySelector("svg text")?.textContent).toBe("S");
  });
});
