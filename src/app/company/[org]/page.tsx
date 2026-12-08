import CompanyControls from '@/components/CompanyControls';
export default async function CompanyPage({params}:{params:Promise<{org:string}>}){
 const {org}=await params;
 return <CompanyControls org={org}/>;
}
