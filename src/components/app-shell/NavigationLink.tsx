import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ComponentProps } from "react";

type NavigationLinkProps = Omit<ComponentProps<typeof Link>, "className" | "href"> & {
  href: string;
  exact?: boolean;
  className: (state: { isActive: boolean }) => string;
};

export function NavigationLink({ href, exact, className, ...props }: NavigationLinkProps) {
  const pathname = usePathname();
  const isActive = pathname === href || (!exact && pathname.startsWith(`${href}/`));

  return <Link href={href} aria-current={isActive ? "page" : undefined} className={className({ isActive })} {...props} />;
}
