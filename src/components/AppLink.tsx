import NextLink from 'next/link';
import type { ComponentProps } from 'react';

/** The link to use inside a workspace. Every page there is made on the server for
 * the person signed in, so fetching it before a click brings nothing back, yet each
 * fetch costs a sign-in check and several database calls. The menu alone did that a
 * dozen times on every page. */
export default function Link(props: ComponentProps<typeof NextLink>) {
  return <NextLink prefetch={false} {...props}/>;
}
