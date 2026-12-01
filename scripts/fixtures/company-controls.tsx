import React from 'react';
import {createRoot} from 'react-dom/client';
import CompanyControls from '../../src/components/CompanyControls';
createRoot(document.getElementById('fixture-root')!).render(<CompanyControls org="company-a"/>);
