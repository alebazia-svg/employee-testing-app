import 'server-only';
import { prisma } from './prisma';
import { getPrivatePayrollBinding } from './payroll-current-read';
import { retailPromo } from './payroll-retail-promo';
import { retailPromoAutomaticEnabled } from './payroll-retail-promo-store';

export async function readEmployeeRetailPromoParticipant(viewer: {
  id: number; role?: string; isActive?: boolean; portalArea?: string; payrollName?: string | null;
}) {
  const name = viewer.payrollName?.trim();
  if (!retailPromoAutomaticEnabled() || viewer.role !== 'EMPLOYEE' || !viewer.isActive
    || viewer.portalArea !== 'WORKDAY' || !name || !Object.values(retailPromo.employees).includes(name)) return null;
  const users = await prisma.user.findMany({
    select: { id: true, name: true, role: true, department: true, isActive: true, payrollName: true },
  });
  return getPrivatePayrollBinding(users, viewer.id) === name ? name : null;
}
