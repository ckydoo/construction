import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import MobileWorkspaceMenu from '../../src/components/MobileWorkspaceMenu';
import {MobileActionTile} from '../../src/components/MobileDesign';
function Fixture(){
 const [open,setOpen]=useState(false),[signedOut,setSignedOut]=useState(false);
 return <div className="mobile-workspace p-4"><button className="btn-primary btn-md" onClick={()=>setOpen(true)}>Open menu fixture</button>
  <p role="status">{signedOut?'Fixture signed out':'Fixture signed in'}</p>
  <MobileActionTile icon="Settings" label="Company settings" description="Manage your workspace details" onClick={()=>{}}/>
  {open&&<MobileWorkspaceMenu org="fixture" name="QA User" groups={[{group:'Jobs & sites',items:[{id:'projects',label:'Jobs',icon:'HardHat',href:'/m/projects'},{id:'tasks',label:'Tasks',icon:'ListTodo',href:'/m/tasks'}]},{group:'Settings',items:[{id:'settings',label:'Settings',icon:'Settings',href:'/settings'},{id:'support',label:'Help & support',icon:'HelpCircle',href:'/support'}]}]} onClose={()=>setOpen(false)} onSignOut={async()=>{setSignedOut(true);setOpen(false);}}/>}
 </div>;
}
createRoot(document.getElementById('fixture-root')!).render(<Fixture/>);
