/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  ShieldCheck,
  Users,
  Plus,
  Trash2,
  Lock,
  Share2,
  Globe,
  CheckCircle2,
  UserX,
  UserCheck,
  Save,
} from 'lucide-react';
import { useFirebaseAuth } from '../contexts/FirebaseAuthContext';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  TeamMemberRecord,
  TeamMemberRole,
  deleteTeamMember,
  sanitizeDomainList,
  sanitizeEmailKey,
  saveOrgGovernance,
  shareOwnedRecordsWithTeam,
  upsertTeamMember,
} from '../services/firestoreSyncService';

interface TeamGovernancePanelProps {
  onLogTelemetry?: (
    level: 'info' | 'success' | 'warn' | 'action',
    msg: string,
    cmd?: string
  ) => void;
}

const ROLE_LABELS: Record<TeamMemberRole, string> = {
  admin: 'Admin',
  fleet_engineer: 'Fleet Engineer',
  bench_tech: 'Bench Technician',
  auditor: 'Auditor (Read-Only)',
};

export const TeamGovernancePanel: React.FC<TeamGovernancePanelProps> = ({
  onLogTelemetry,
}) => {
  const {
    user,
    effectiveRole,
    isBootstrapAdmin,
    isAdmin,
    isRevoked,
    isDomainBlocked,
    canWriteFleet,
    canAuthorBlueprints,
    orgGovernance,
    teamMembers,
    activeTeamEmails,
  } = useFirebaseAuth();

  // Organization governance form state
  const [orgName, setOrgName] = useState<string>(orgGovernance.organizationName);
  const [sharedWorkspaceEnabled, setSharedWorkspaceEnabled] = useState<boolean>(
    orgGovernance.sharedWorkspaceEnabled
  );
  const [enforceImmutableReceipts, setEnforceImmutableReceipts] = useState<boolean>(
    orgGovernance.enforceImmutableReceipts
  );
  const [defaultNewMemberRole, setDefaultNewMemberRole] = useState<
    'fleet_engineer' | 'bench_tech' | 'auditor'
  >(orgGovernance.defaultNewMemberRole);
  const [allowedDomains, setAllowedDomains] = useState<string[]>(orgGovernance.allowedDomains);
  const [domainInput, setDomainInput] = useState<string>('');
  const [isSavingPolicy, setIsSavingPolicy] = useState<boolean>(false);
  const [isSharingRecords, setIsSharingRecords] = useState<boolean>(false);

  // Add member form state
  const [memberEmail, setMemberEmail] = useState<string>('');
  const [memberName, setMemberName] = useState<string>('');
  const [memberRole, setMemberRole] = useState<TeamMemberRole>(
    orgGovernance.defaultNewMemberRole
  );
  const [isMutatingRoster, setIsMutatingRoster] = useState<boolean>(false);

  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    setOrgName(orgGovernance.organizationName);
    setSharedWorkspaceEnabled(orgGovernance.sharedWorkspaceEnabled);
    setEnforceImmutableReceipts(orgGovernance.enforceImmutableReceipts);
    setDefaultNewMemberRole(orgGovernance.defaultNewMemberRole);
    setAllowedDomains(orgGovernance.allowedDomains);
  }, [orgGovernance]);

  const computeAdminReaders = useMemo(
    () => (roster: TeamMemberRecord[], extraAdminEmail?: string) => {
      const set = new Set<string>([BOOTSTRAP_ADMIN_EMAIL]);
      for (const m of roster) {
        if (m.status === 'active' && m.role === 'admin') {
          set.add(m.email.toLowerCase());
        }
      }
      if (extraAdminEmail) {
        set.add(extraAdminEmail.toLowerCase());
      }
      return Array.from(set).slice(0, 15);
    },
    []
  );

  const handleAddDomain = () => {
    const cleaned = sanitizeDomainList([domainInput], 1);
    if (cleaned.length === 0) {
      setFeedback({
        kind: 'error',
        text: 'Enter a valid corporate email domain (for example: company.com).',
      });
      return;
    }
    if (allowedDomains.includes(cleaned[0])) {
      setDomainInput('');
      return;
    }
    if (allowedDomains.length >= 10) {
      setFeedback({ kind: 'error', text: 'Up to 10 allowed email domains can be configured.' });
      return;
    }
    setAllowedDomains((prev) => [...prev, cleaned[0]]);
    setDomainInput('');
    setFeedback(null);
  };

  const handleRemoveDomain = (domain: string) => {
    setAllowedDomains((prev) => prev.filter((d) => d !== domain));
  };

  const handleSaveGovernancePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !isAdmin || isSavingPolicy) return;
    setIsSavingPolicy(true);
    setFeedback(null);
    try {
      await saveOrgGovernance({
        organizationName: orgName.trim() || 'PowerStage Enterprise Bench',
        allowedDomains,
        enforceImmutableReceipts,
        sharedWorkspaceEnabled,
        defaultNewMemberRole,
        updatedBy: user.email || BOOTSTRAP_ADMIN_EMAIL,
      });
      setFeedback({
        kind: 'ok',
        text: 'Saved organization governance policy. Firestore security rules enforce these controls immediately.',
      });
      onLogTelemetry?.(
        'success',
        `Updated Org Governance (shared=${sharedWorkspaceEnabled}, immutable=${enforceImmutableReceipts}, domains=${allowedDomains.length})`
      );
    } catch (err: any) {
      setFeedback({
        kind: 'error',
        text: err?.message || 'Unable to save organization governance policy.',
      });
    } finally {
      setIsSavingPolicy(false);
    }
  };

  const handleShareExistingWithTeam = async () => {
    if (!user || !isAdmin || isSharingRecords) return;
    setIsSharingRecords(true);
    setFeedback(null);
    try {
      const targetEmails = sharedWorkspaceEnabled ? activeTeamEmails : [];
      const res = await shareOwnedRecordsWithTeam(
        user.uid,
        targetEmails,
        user.email || user.displayName || 'Admin'
      );
      const total = res.updatedBatches + res.updatedDevices + res.updatedBlueprints;
      setFeedback({
        kind: 'ok',
        text: sharedWorkspaceEnabled
          ? `Shared ${total} record(s) (${res.updatedBatches} batches, ${res.updatedDevices} devices, ${res.updatedBlueprints} blueprints) with ${targetEmails.length} active team member(s).`
          : `Cleared team sharing on ${total} owned record(s) (private owner-only mode).`,
      });
      onLogTelemetry?.(
        'success',
        `Updated team workspace sharing across ${total} fleet/blueprint record(s)`
      );
    } catch (err: any) {
      setFeedback({
        kind: 'error',
        text: err?.message || 'Unable to synchronize shared team workspace records.',
      });
    } finally {
      setIsSharingRecords(false);
    }
  };

  const syncAdminReadersAcrossRoster = async (nextRoster: TeamMemberRecord[], actorEmail: string) => {
    const readers = computeAdminReaders(nextRoster);
    for (const m of nextRoster) {
      const currentKey = [...m.adminReaders].sort().join(',');
      const targetKey = [...readers].sort().join(',');
      if (currentKey !== targetKey) {
        try {
          await upsertTeamMember({
            email: m.email,
            displayName: m.displayName,
            role: m.role,
            status: m.status,
            workspaceId: m.workspaceId,
            addedBy: m.addedBy || actorEmail,
            adminReaders: readers,
          });
        } catch {
          // Best-effort sync for delegated admin visibility
        }
      }
    }
  };

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !isAdmin || isMutatingRoster) return;
    const safeEmail = sanitizeEmailKey(memberEmail);
    if (!safeEmail) {
      setFeedback({ kind: 'error', text: 'Enter a valid Google account email address.' });
      return;
    }
    setIsMutatingRoster(true);
    setFeedback(null);
    try {
      const actor = user.email || BOOTSTRAP_ADMIN_EMAIL;
      const nextAdminReaders = computeAdminReaders(
        teamMembers,
        memberRole === 'admin' ? safeEmail : undefined
      );
      await upsertTeamMember({
        email: safeEmail,
        displayName: memberName.trim() || safeEmail.split('@')[0],
        role: memberRole,
        status: 'active',
        workspaceId: 'primary_bench',
        addedBy: actor,
        adminReaders: nextAdminReaders,
      });

      if (memberRole === 'admin') {
        const simulated: TeamMemberRecord[] = [
          ...teamMembers.filter((m) => m.email !== safeEmail),
          {
            email: safeEmail,
            displayName: memberName.trim() || safeEmail.split('@')[0],
            role: 'admin',
            status: 'active',
            workspaceId: 'primary_bench',
            addedBy: actor,
            adminReaders: nextAdminReaders,
          },
        ];
        await syncAdminReadersAcrossRoster(simulated, actor);
      }

      setMemberEmail('');
      setMemberName('');
      setFeedback({
        kind: 'ok',
        text: `Added ${safeEmail} as ${ROLE_LABELS[memberRole]}.`,
      });
      onLogTelemetry?.('success', `Provisioned team member ${safeEmail} (${memberRole})`);
    } catch (err: any) {
      setFeedback({
        kind: 'error',
        text: err?.message || 'Unable to add team member.',
      });
    } finally {
      setIsMutatingRoster(false);
    }
  };

  const handleUpdateMember = async (
    member: TeamMemberRecord,
    patch: Partial<Pick<TeamMemberRecord, 'role' | 'status'>>
  ) => {
    if (!user || !isAdmin || isMutatingRoster) return;
    if (member.email === BOOTSTRAP_ADMIN_EMAIL) return;
    setIsMutatingRoster(true);
    setFeedback(null);
    try {
      const actor = user.email || BOOTSTRAP_ADMIN_EMAIL;
      const updatedRole = patch.role ?? member.role;
      const updatedStatus = patch.status ?? member.status;
      const simulated = teamMembers.map((m) =>
        m.email === member.email ? { ...m, role: updatedRole, status: updatedStatus } : m
      );
      const nextReaders = computeAdminReaders(simulated);
      await upsertTeamMember({
        email: member.email,
        displayName: member.displayName,
        role: updatedRole,
        status: updatedStatus,
        workspaceId: member.workspaceId,
        addedBy: actor,
        adminReaders: nextReaders,
      });
      if (member.role === 'admin' || updatedRole === 'admin') {
        await syncAdminReadersAcrossRoster(simulated, actor);
      }
      setFeedback({
        kind: 'ok',
        text: `Updated ${member.email} -> ${ROLE_LABELS[updatedRole]} (${updatedStatus}).`,
      });
      onLogTelemetry?.('info', `Updated team role for ${member.email}: ${updatedRole}/${updatedStatus}`);
    } catch (err: any) {
      setFeedback({
        kind: 'error',
        text: err?.message || 'Unable to update team member.',
      });
    } finally {
      setIsMutatingRoster(false);
    }
  };

  const handleRemoveMember = async (email: string) => {
    if (!user || !isAdmin || isMutatingRoster) return;
    if (email === BOOTSTRAP_ADMIN_EMAIL) return;
    setIsMutatingRoster(true);
    setFeedback(null);
    try {
      await deleteTeamMember(email);
      setFeedback({ kind: 'ok', text: `Removed ${email} from the team roster.` });
      onLogTelemetry?.('warn', `Removed ${email} from team roster`);
    } catch (err: any) {
      setFeedback({
        kind: 'error',
        text: err?.message || 'Unable to remove team member.',
      });
    } finally {
      setIsMutatingRoster(false);
    }
  };

  if (!user) {
    return (
      <div className="p-6">
        <div className="p-6 rounded-2xl border border-slate-200 bg-slate-50 text-xs text-slate-600">
          Sign in with Google on the <strong>Cloud Inventory</strong> tab to manage team roles, shared workspace access, domain allowlists, and immutable compliance retention.
        </div>
      </div>
    );
  }

  return (
    <div className="p-6 space-y-6">
      {/* Current Operator Access Summary */}
      <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-blue-600" />
            <span className="text-sm font-semibold text-slate-900">
              {orgGovernance.organizationName}
            </span>
            <span className="text-xs font-mono text-slate-500">·</span>
            <span className="text-xs font-semibold text-blue-700">
              Your Role: {ROLE_LABELS[effectiveRole]}
              {isBootstrapAdmin ? ' (Primary Owner)' : ''}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
            <span>
              Fleet Writes:{' '}
              <strong className={canWriteFleet ? 'text-emerald-700' : 'text-rose-700'}>
                {canWriteFleet ? 'Allowed' : 'Blocked'}
              </strong>
            </span>
            <span aria-hidden="true" className="text-slate-300">·</span>
            <span>
              Blueprint Authoring:{' '}
              <strong className={canAuthorBlueprints ? 'text-emerald-700' : 'text-slate-700'}>
                {canAuthorBlueprints ? 'Allowed' : 'Read & Deploy Only'}
              </strong>
            </span>
            <span aria-hidden="true" className="text-slate-300">·</span>
            <span>
              Shared Workspace:{' '}
              <strong className="text-slate-900">
                {orgGovernance.sharedWorkspaceEnabled ? 'Enabled' : 'Owner-Isolated'}
              </strong>
            </span>
            <span aria-hidden="true" className="text-slate-300">·</span>
            <span>
              Immutable Compliance Lock:{' '}
              <strong className={orgGovernance.enforceImmutableReceipts ? 'text-blue-700' : 'text-slate-700'}>
                {orgGovernance.enforceImmutableReceipts ? 'Enforced' : 'Standard'}
              </strong>
            </span>
          </div>
        </div>

        {(isRevoked || isDomainBlocked) && (
          <div className="px-3.5 py-2 rounded-xl border border-rose-200 bg-rose-50 text-xs text-rose-800 font-medium">
            {isRevoked
              ? 'Your team access has been revoked by an administrator.'
              : 'Your email domain is outside the organization allowlist. Contact an admin to be added.'}
          </div>
        )}
      </div>

      {feedback && (
        <div
          className={`px-4 py-2.5 rounded-xl border text-xs flex items-center justify-between gap-3 ${
            feedback.kind === 'error'
              ? 'border-rose-200 bg-rose-50 text-rose-800'
              : 'border-blue-200 bg-blue-50 text-blue-900'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="font-semibold underline cursor-pointer shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Main 2-Column Governance + Roster Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Organization Governance Policy */}
        <form
          onSubmit={(e) => void handleSaveGovernancePolicy(e)}
          className="xl:col-span-5 p-5 rounded-2xl border border-slate-200 bg-white space-y-4"
        >
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200">
            <div className="flex items-center gap-2">
              <Lock className="w-4 h-4 text-blue-600" />
              <h3 className="text-sm font-semibold text-slate-900">
                Organization Security Policy
              </h3>
            </div>
            {!isAdmin && (
              <span className="text-[11px] font-medium text-slate-500">Admin Read-Only</span>
            )}
          </div>

          <div className="space-y-1">
            <label className="text-[11px] font-semibold text-slate-600">
              Organization / Depot Name
            </label>
            <input
              type="text"
              disabled={!isAdmin}
              value={orgName}
              onChange={(e) => setOrgName(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white disabled:bg-slate-50 text-xs text-slate-900"
            />
          </div>

          <div className="space-y-2.5 pt-1">
            <label className="flex items-start gap-2.5 text-xs text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                disabled={!isAdmin}
                checked={sharedWorkspaceEnabled}
                onChange={(e) => setSharedWorkspaceEnabled(e.target.checked)}
                className="mt-0.5 w-4 h-4 rounded text-blue-600 cursor-pointer"
              />
              <span>
                <strong className="block text-slate-900">Shared Team Workspace</strong>
                <span className="text-slate-600">
                  Automatically share newly created pallet batches, staged devices, and UEM blueprints with active team members.
                </span>
              </span>
            </label>

            <label className="flex items-start gap-2.5 text-xs text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                disabled={!isAdmin}
                checked={enforceImmutableReceipts}
                onChange={(e) => setEnforceImmutableReceipts(e.target.checked)}
                className="mt-0.5 w-4 h-4 rounded text-blue-600 cursor-pointer"
              />
              <span>
                <strong className="block text-slate-900">Immutable Compliance Retention</strong>
                <span className="text-slate-600">
                  Server-side Firestore rules block non-admins from deleting compliance receipts, batches, staged devices, or published blueprints.
                </span>
              </span>
            </label>
          </div>

          <div className="space-y-1.5 pt-1">
            <label className="text-[11px] font-semibold text-slate-600 flex items-center gap-1.5">
              <Globe className="w-3.5 h-3.5 text-slate-500" />
              <span>Allowed Corporate Email Domains ({allowedDomains.length}/10)</span>
            </label>
            <p className="text-[11px] text-slate-500">
              Leave empty to allow any verified Google sign-in, or restrict writes to specific corporate domains (explicitly invited team members are always permitted).
            </p>
            {isAdmin && (
              <div className="flex gap-2">
                <input
                  type="text"
                  value={domainInput}
                  onChange={(e) => setDomainInput(e.target.value)}
                  placeholder="company.com"
                  className="flex-1 px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-mono text-slate-900"
                />
                <button
                  type="button"
                  onClick={handleAddDomain}
                  className="px-3 py-1.5 rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-800 cursor-pointer whitespace-nowrap"
                >
                  Add Domain
                </button>
              </div>
            )}
            {allowedDomains.length > 0 ? (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {allowedDomains.map((d) => (
                  <span
                    key={d}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 font-mono text-[11px] text-slate-800"
                  >
                    <span>@{d}</span>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => handleRemoveDomain(d)}
                        className="text-slate-400 hover:text-rose-600 cursor-pointer"
                        aria-label={`Remove ${d}`}
                      >
                        ×
                      </button>
                    )}
                  </span>
                ))}
              </div>
            ) : (
              <div className="text-[11px] text-slate-500 italic">
                No domain restriction active (open to verified sign-ins).
              </div>
            )}
          </div>

          <div className="space-y-1">
            <label className="text-[11px] font-semibold text-slate-600">
              Default Role for New Team Invites
            </label>
            <select
              disabled={!isAdmin}
              value={defaultNewMemberRole}
              onChange={(e) =>
                setDefaultNewMemberRole(
                  e.target.value as 'fleet_engineer' | 'bench_tech' | 'auditor'
                )
              }
              className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white disabled:bg-slate-50 text-xs text-slate-900"
            >
              <option value="bench_tech">Bench Technician (Stage &amp; Verify Devices)</option>
              <option value="fleet_engineer">Fleet Engineer (Stage + Author Blueprints)</option>
              <option value="auditor">Auditor (Strictly Read-Only Compliance)</option>
            </select>
          </div>

          {isAdmin && (
            <div className="pt-2 flex flex-wrap items-center gap-2">
              <button
                type="submit"
                disabled={isSavingPolicy}
                className="min-h-[38px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{isSavingPolicy ? 'Saving...' : 'Save Governance Policy'}</span>
              </button>

              <button
                type="button"
                disabled={isSharingRecords}
                onClick={() => void handleShareExistingWithTeam()}
                className="min-h-[38px] px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Share2 className="w-3.5 h-3.5 text-blue-600" />
                <span>
                  {isSharingRecords
                    ? 'Syncing...'
                    : sharedWorkspaceEnabled
                    ? `Sync Existing Records to Team (${activeTeamEmails.length})`
                    : 'Make Existing Records Owner-Only'}
                </span>
              </button>
            </div>
          )}
        </form>

        {/* Right: Team Members & Delegated Admins Roster */}
        <div className="xl:col-span-7 p-5 rounded-2xl border border-slate-200 bg-white space-y-4">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200">
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-blue-600" />
              <h3 className="text-sm font-semibold text-slate-900">
                Team Roster &amp; Delegated Admins
              </h3>
            </div>
            <span className="text-xs text-slate-500 tabular-nums">
              {teamMembers.length + 1} seat(s) configured
            </span>
          </div>

          {isAdmin ? (
            <>
              <form
                onSubmit={(e) => void handleAddMember(e)}
                className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end"
              >
                <div className="sm:col-span-4 space-y-1">
                  <label className="text-[11px] font-semibold text-slate-600">
                    Google Account Email *
                  </label>
                  <input
                    type="text"
                    value={memberEmail}
                    onChange={(e) => setMemberEmail(e.target.value)}
                    placeholder="tech@company.com"
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-mono text-slate-900"
                  />
                </div>
                <div className="sm:col-span-3 space-y-1">
                  <label className="text-[11px] font-semibold text-slate-600">Display Name</label>
                  <input
                    type="text"
                    value={memberName}
                    onChange={(e) => setMemberName(e.target.value)}
                    placeholder="Alex Rivera"
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-900"
                  />
                </div>
                <div className="sm:col-span-3 space-y-1">
                  <label className="text-[11px] font-semibold text-slate-600">Role</label>
                  <select
                    value={memberRole}
                    onChange={(e) => setMemberRole(e.target.value as TeamMemberRole)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-900"
                  >
                    <option value="bench_tech">Bench Technician</option>
                    <option value="fleet_engineer">Fleet Engineer</option>
                    <option value="auditor">Auditor (Read-Only)</option>
                    <option value="admin">Delegated Admin</option>
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <button
                    type="submit"
                    disabled={isMutatingRoster || !memberEmail.trim()}
                    className="w-full min-h-[34px] px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-xs font-semibold inline-flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add</span>
                  </button>
                </div>
              </form>

              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                      <th className="py-2.5 px-3">Operator</th>
                      <th className="py-2.5 px-3">Role</th>
                      <th className="py-2.5 px-3">Status</th>
                      <th className="py-2.5 px-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    <tr className="bg-blue-50/40">
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-slate-900">Primary Workspace Owner</div>
                        <div className="font-mono text-[11px] text-slate-500">
                          {BOOTSTRAP_ADMIN_EMAIL}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-semibold text-blue-700">Bootstrap Admin</td>
                      <td className="py-2.5 px-3 text-emerald-700 font-medium">
                        <span className="inline-flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Active</span>
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right text-[11px] text-slate-400">
                        Protected
                      </td>
                    </tr>

                    {teamMembers
                      .filter((m) => m.email !== BOOTSTRAP_ADMIN_EMAIL)
                      .map((m) => (
                        <tr key={m.email} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-3">
                            <div className="font-medium text-slate-900">{m.displayName}</div>
                            <div className="font-mono text-[11px] text-slate-500">{m.email}</div>
                          </td>
                          <td className="py-2.5 px-3">
                            <select
                              disabled={isMutatingRoster}
                              value={m.role}
                              onChange={(e) =>
                                void handleUpdateMember(m, {
                                  role: e.target.value as TeamMemberRole,
                                })
                              }
                              className="px-2 py-1 rounded-lg border border-slate-300 bg-white text-xs text-slate-900 cursor-pointer"
                            >
                              <option value="admin">Delegated Admin</option>
                              <option value="fleet_engineer">Fleet Engineer</option>
                              <option value="bench_tech">Bench Technician</option>
                              <option value="auditor">Auditor (Read-Only)</option>
                            </select>
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap font-medium">
                            <span
                              className={
                                m.status === 'active' ? 'text-emerald-700' : 'text-rose-700'
                              }
                            >
                              {m.status === 'active' ? 'Active' : 'Revoked'}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isMutatingRoster}
                                onClick={() =>
                                  void handleUpdateMember(m, {
                                    status: m.status === 'active' ? 'revoked' : 'active',
                                  })
                                }
                                title={
                                  m.status === 'active' ? 'Revoke Access' : 'Restore Access'
                                }
                                className="px-2 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                              >
                                {m.status === 'active' ? (
                                  <>
                                    <UserX className="w-3.5 h-3.5 text-rose-600" />
                                    <span>Revoke</span>
                                  </>
                                ) : (
                                  <>
                                    <UserCheck className="w-3.5 h-3.5 text-emerald-600" />
                                    <span>Restore</span>
                                  </>
                                )}
                              </button>
                              <button
                                type="button"
                                disabled={isMutatingRoster}
                                onClick={() => void handleRemoveMember(m.email)}
                                aria-label={`Remove ${m.email}`}
                                className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-rose-50 hover:border-rose-200 text-slate-500 hover:text-rose-700 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-600 leading-relaxed">
              Only workspace administrators can view or modify the team member roster. Your signed-in account (
              <span className="font-mono text-slate-800">{user.email}</span>) is currently operating under the{' '}
              <strong className="text-slate-900">{ROLE_LABELS[effectiveRole]}</strong> role enforced by Firestore security rules.
            </div>
          )}
        </div>
      </div>

      {/* Server-Enforced Role Permissions Matrix */}
      <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
          <h3 className="text-xs font-semibold text-slate-900">
            Server-Enforced Firestore RBAC Permissions Matrix
          </h3>
          <span className="text-[11px] text-slate-500">
            Enforced at database level in firestore.rules
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-600 font-semibold">
                <th className="py-2.5 px-4">Capability</th>
                <th className="py-2.5 px-4">Admin</th>
                <th className="py-2.5 px-4">Fleet Engineer</th>
                <th className="py-2.5 px-4">Bench Technician</th>
                <th className="py-2.5 px-4">Auditor</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700">
              <tr>
                <td className="py-2.5 px-4 font-medium text-slate-900">
                  Manage Team Roster, Roles &amp; Domain Policy
                </td>
                <td className="py-2.5 px-4 text-emerald-700 font-semibold">Full</td>
                <td className="py-2.5 px-4 text-slate-400">Denied</td>
                <td className="py-2.5 px-4 text-slate-400">Denied</td>
                <td className="py-2.5 px-4 text-slate-400">Denied</td>
              </tr>
              <tr>
                <td className="py-2.5 px-4 font-medium text-slate-900">
                  Create, Version &amp; Publish UEM Blueprints
                </td>
                <td className="py-2.5 px-4 text-emerald-700 font-semibold">Full</td>
                <td className="py-2.5 px-4 text-emerald-700 font-semibold">Allowed</td>
                <td className="py-2.5 px-4 text-slate-600">Read &amp; Deploy Only</td>
                <td className="py-2.5 px-4 text-slate-600">Read Only</td>
              </tr>
              <tr>
                <td className="py-2.5 px-4 font-medium text-slate-900">
                  Stage Devices, Create Batches &amp; Sign Receipts
                </td>
                <td className="py-2.5 px-4 text-emerald-700 font-semibold">Full</td>
                <td className="py-2.5 px-4 text-emerald-700 font-semibold">Allowed</td>
                <td className="py-2.5 px-4 text-emerald-700 font-semibold">Allowed</td>
                <td className="py-2.5 px-4 text-slate-400">Denied</td>
              </tr>
              <tr>
                <td className="py-2.5 px-4 font-medium text-slate-900">
                  Delete Verified Devices, Archived Batches or Receipts
                </td>
                <td className="py-2.5 px-4 text-emerald-700 font-semibold">Admin Override</td>
                <td className="py-2.5 px-4 text-slate-600">Blocked when Locked</td>
                <td className="py-2.5 px-4 text-slate-400">Denied</td>
                <td className="py-2.5 px-4 text-slate-400">Denied</td>
              </tr>
              <tr>
                <td className="py-2.5 px-4 font-medium text-slate-900">
                  View Shared Inventory &amp; Export Compliance CSVs
                </td>
                <td className="py-2.5 px-4 text-emerald-700 font-semibold">Allowed</td>
                <td className="py-2.5 px-4 text-emerald-700 font-semibold">Allowed</td>
                <td className="py-2.5 px-4 text-emerald-700 font-semibold">Allowed</td>
                <td className="py-2.5 px-4 text-emerald-700 font-semibold">Allowed</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
