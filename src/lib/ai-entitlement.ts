/** Complimentary workspaces retain their explicitly granted access. A free
 * trial, absent subscription or overdue subscription does not grant AI access. */
export const AI_UPGRADE_MESSAGE='Upgrade to a paid plan to use Myla Assistant.';
export function aiSubscriptionAllowed(status:unknown):boolean{
 return status==='active'||status==='comped';
}
export function isWorkspaceAiApi(pathname:string):boolean{
 const parts=pathname.split('/').filter(Boolean);
 return parts[0]==='api'&&!!parts[1]&&parts[2]==='ai';
}
