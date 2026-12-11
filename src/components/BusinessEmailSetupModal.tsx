/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import {
  X,
  Mail,
  ShieldCheck,
  Globe,
  Key,
  Server,
  CheckCircle2,
  Copy,
  Check,
  ExternalLink,
  ChevronRight,
  ChevronLeft,
  Sparkles,
  Lock,
  ArrowRight,
  AlertCircle,
  RefreshCw,
  Terminal,
  Settings
} from 'lucide-react';

interface BusinessEmailSetupModalProps {
  isOpen: boolean;
  onClose: () => void;
  isDark?: boolean;
  currentSenderEmail?: string;
  onUpdateSenderEmail?: (newEmail: string) => void;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', msg: string, cmd?: string) => void;
}

export const BusinessEmailSetupModal: React.FC<BusinessEmailSetupModalProps> = ({
  isOpen,
  onClose,
  currentSenderEmail = 'vip@powerstagepro.com',
  onUpdateSenderEmail,
  onLogTelemetry
}) => {
  void currentSenderEmail;
  // CRITICAL: Call all hooks unconditionally before early return!
  const [activeStep, setActiveStep] = useState<number>(1);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [selectedProvider, setSelectedProvider] = useState<'workspace' | 'zoho' | 'cloudflare_resend'>('workspace');
  const [targetDomain, setTargetDomain] = useState<string>('powerstagepro.com');
  const [isVerifyingDns, setIsVerifyingDns] = useState<boolean>(false);
  const [dnsVerificationStatus, setDnsVerificationStatus] = useState<'idle' | 'validating' | 'verified' | 'failed'>('idle');
  const [dnsAuditMessage, setDnsAuditMessage] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleCopy = (id: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(id);
    setTimeout(() => setCopiedKey(null), 2500);
  };

  const handleVerifyLiveDns = async () => {
    const domain = targetDomain.trim();
    if (!domain) return;
    setIsVerifyingDns(true);
    setDnsVerificationStatus('validating');
    setDnsAuditMessage(null);

    try {
      const headers = { Accept: 'application/dns-json' };
      const [mxRes, txtRes, dmarcRes] = await Promise.all([
        fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(domain)}&type=MX`, { headers }),
        fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(domain)}&type=TXT`, { headers }),
        fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(`_dmarc.${domain}`)}&type=TXT`, { headers }),
      ]);

      const [mxJson, txtJson, dmarcJson] = await Promise.all([mxRes.json(), txtRes.json(), dmarcRes.json()]);
      const mxAnswers: Array<{ data: string }> = mxJson?.Answer || [];
      const txtAnswers: Array<{ data: string }> = txtJson?.Answer || [];
      const dmarcAnswers: Array<{ data: string }> = dmarcJson?.Answer || [];

      const hasMx = mxAnswers.length > 0;
      const hasSpf = txtAnswers.some(a => (a.data || '').toLowerCase().includes('v=spf1'));
      const hasDmarc = dmarcAnswers.some(a => (a.data || '').toLowerCase().includes('v=dmarc1'));

      const summary = `MX: ${hasMx ? mxAnswers.length : 0} record(s) · SPF: ${hasSpf ? 'Present' : 'Missing'} · DMARC: ${hasDmarc ? 'Present' : 'Missing'}`;
      setDnsAuditMessage(summary);

      if (hasMx && hasSpf && hasDmarc) {
        setDnsVerificationStatus('verified');
        onLogTelemetry?.('success', `Live DoH DNS verified for ${domain}: ${summary}`);
      } else {
        setDnsVerificationStatus('failed');
        onLogTelemetry?.('warn', `Live DoH DNS incomplete for ${domain}: ${summary}`);
      }
    } catch (err: any) {
      setDnsVerificationStatus('failed');
      setDnsAuditMessage(err?.message || 'DNS-over-HTTPS query failed');
      onLogTelemetry?.('warn', `Live DoH lookup error for ${domain}: ${err?.message || 'Network error'}`);
    } finally {
      setIsVerifyingDns(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/40 backdrop-blur-xs animate-fade-in">
      <div className="w-full max-w-4xl max-h-[90vh] rounded-3xl border shadow-2xl flex flex-col overflow-hidden bg-white border-slate-200 text-slate-900">
        {/* Modal Header */}
        <div className="px-6 py-5 border-b flex items-center justify-between shrink-0 border-slate-200 bg-slate-50">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-600">
              <Mail className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base sm:text-lg font-bold tracking-tight text-slate-900">
                  Business Email &amp; Privacy Shield Setup
                </h2>
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                  <ShieldCheck className="w-3 h-3" />
                  Zero Personal Email Leak
                </span>
              </div>
              <p className="text-xs text-slate-600">
                Establish <span className="font-mono font-semibold text-amber-700">vip@{targetDomain}</span> so you can pitch tier-1 enterprise partners without exposing your personal address.
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-2 rounded-xl transition cursor-pointer hover:bg-slate-200/70 text-slate-500 hover:text-slate-900"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 4-Step Navigation Tabs */}
        <div className="px-6 py-3 border-b flex items-center justify-between gap-2 overflow-x-auto shrink-0 border-slate-200 bg-slate-100/70">
          {[
            { step: 1, title: '1. Acquire Domain', desc: 'Secure powerstagepro.com' },
            { step: 2, title: '2. Select Mailbox Host', desc: 'Workspace, Zoho, or Resend' },
            { step: 3, title: '3. Configure DNS Records', desc: 'MX, SPF, DKIM & DMARC' },
            { step: 4, title: '4. Gmail "Send As" Alias', desc: 'Zero Personal Exposure' }
          ].map(s => (
            <button
              key={s.step}
              onClick={() => setActiveStep(s.step)}
              className={`flex-1 min-w-[170px] text-left p-2.5 rounded-xl border text-xs font-medium transition cursor-pointer ${
                activeStep === s.step
                  ? 'bg-amber-50 border-amber-300 text-amber-900 font-bold shadow-xs'
                  : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-white/80'
              }`}
            >
              <div className="font-semibold">{s.title}</div>
              <div className={`text-[10px] ${activeStep === s.step ? 'text-amber-700' : 'text-slate-500'}`}>
                {s.desc}
              </div>
            </button>
          ))}
        </div>

        {/* Modal Scrollable Body */}
        <div className="p-6 overflow-y-auto space-y-6 flex-1 bg-white">
          {/* STEP 1: DOMAIN REGISTRATION */}
          {activeStep === 1 && (
            <div className="space-y-6 animate-fade-in">
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <span className="p-1 rounded-md bg-blue-50 text-blue-700 border border-blue-200 font-mono text-xs font-bold">STEP 1 OF 4</span>
                  <h3 className="text-base font-bold text-slate-900">Acquire Your Dedicated Business Domain</h3>
                </div>
                <p className="text-xs leading-relaxed text-slate-600">
                  To send emails from <span className="font-mono text-amber-700 font-semibold">vip@powerstagepro.com</span>, you need to register the custom domain. Modern registrars include <strong>Free WHOIS Privacy Protection</strong>, ensuring your personal legal name, physical address, and personal email are completely concealed from public lookup directories.
                </p>
              </div>

              {/* Target Domain Input & Recommendations */}
              <div className="p-4 rounded-2xl border space-y-3 bg-slate-50 border-slate-200">
                <label className="text-xs font-bold uppercase tracking-wider text-slate-600 block">
                  Your Target Domain Name
                </label>
                <div className="flex items-center gap-3">
                  <div className="relative flex-1">
                    <Globe className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={targetDomain}
                      onChange={e => setTargetDomain(e.target.value.toLowerCase().replace(/[^a-z0-9.-]/g, ''))}
                      placeholder="powerstagepro.com"
                      className="w-full pl-10 pr-4 py-2.5 rounded-xl font-mono text-sm border focus:outline-none focus:border-amber-500 bg-white border-slate-300 text-slate-900"
                    />
                  </div>
                  <button
                    onClick={() => {
                      onUpdateSenderEmail?.(`vip@${targetDomain}`);
                      handleCopy('domain-saved', `vip@${targetDomain}`);
                    }}
                    className="px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold transition cursor-pointer shrink-0 flex items-center gap-1.5"
                  >
                    {copiedKey === 'domain-saved' ? <Check className="w-3.5 h-3.5" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                    <span>{copiedKey === 'domain-saved' ? 'Saved!' : 'Set as Active'}</span>
                  </button>
                </div>
              </div>

              {/* Top Registrar Recommendations */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {[
                  {
                    name: 'Cloudflare Registrar',
                    badge: 'Recommended for Tech',
                    cost: '~$9.77 / year (At-cost, zero markup)',
                    perks: ['Free WHOIS privacy forever', 'Free DNSSEC & fast Anycast DNS', 'Free Cloudflare Email Routing'],
                    url: 'https://www.cloudflare.com/products/registrar/'
                  },
                  {
                    name: 'Namecheap',
                    badge: 'Easiest Setup',
                    cost: '~$10.28 / year',
                    perks: ['Free Lifetime WhoisGuard privacy', 'Instant DNS setup with Google Workspace', 'Accepts PayPal & Cards'],
                    url: 'https://www.namecheap.com'
                  },
                  {
                    name: 'Porkbun',
                    badge: 'Lowest Cost',
                    cost: '~$10.37 / year',
                    perks: ['Free URL & email forwarding', 'Free WHOIS privacy', 'Highly rated developer experience'],
                    url: 'https://porkbun.com'
                  }
                ].map(reg => (
                  <div
                    key={reg.name}
                    className="p-4 rounded-2xl border flex flex-col justify-between space-y-3 bg-white border-slate-200 shadow-xs"
                  >
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-slate-900">{reg.name}</span>
                        <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-blue-50 text-blue-700 border border-blue-200">
                          {reg.badge}
                        </span>
                      </div>
                      <div className="text-xs font-mono text-amber-700 font-semibold">{reg.cost}</div>
                      <ul className="text-[11px] space-y-1 text-slate-600">
                        {reg.perks.map((p, i) => (
                          <li key={i} className="flex items-start gap-1.5">
                            <Check className="w-3 h-3 text-emerald-600 shrink-0 mt-0.5" />
                            <span>{p}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <a
                      href={reg.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-full py-2 rounded-xl text-center text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 flex items-center justify-center gap-1.5 transition"
                    >
                      <span>Visit Registrar</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                ))}
              </div>

              {/* Privacy Shield Notice */}
              <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs flex items-start gap-3">
                <Lock className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <span className="font-bold block">Privacy Protection Guaranteed</span>
                  <p className="text-[11px] text-emerald-800 leading-relaxed">
                    Once the domain is registered with WHOIS privacy, the public sees proxy information (e.g. &quot;Privacy Protected by Withheld for Privacy ehf&quot;). Your personal email (<span className="font-mono font-semibold text-slate-900">elnickoelburke@gmail.com</span>) remains 100% confidential and is never disclosed to recipients.
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* STEP 2: MAILBOX HOST SELECTION */}
          {activeStep === 2 && (
            <div className="space-y-6 animate-fade-in">
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <span className="p-1 rounded-md bg-blue-50 text-blue-700 border border-blue-200 font-mono text-xs font-bold">STEP 2 OF 4</span>
                  <h3 className="text-base font-bold text-slate-900">Select Your Mail Hosting Provider</h3>
                </div>
                <p className="text-xs leading-relaxed text-slate-600">
                  Choose how you want to handle incoming and outgoing messages for <span className="font-mono text-amber-700 font-semibold">vip@{targetDomain}</span>. You can choose a full business suite, an ultra-low-cost dedicated mailbox, or free Cloudflare forwarding paired with a transactional email API.
                </p>
              </div>

              {/* Provider Options Grid */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {[
                  {
                    id: 'workspace' as const,
                    name: 'Google Workspace',
                    tag: 'Industry Standard',
                    price: '$6.00 / month / user',
                    desc: 'Log in with your custom domain directly on mail.google.com with the standard Gmail UI.',
                    points: [
                      'Highest inbox delivery score (99.8%)',
                      'Zero learning curve (identical to personal Gmail)',
                      'Includes Google Drive, Meet, and Calendar'
                    ]
                  },
                  {
                    id: 'zoho' as const,
                    name: 'Zoho Mail',
                    tag: 'Most Economical',
                    price: '$1.00 / mo (or Free for 5 users)',
                    desc: 'A robust, dedicated ad-free business webmail platform tailored for custom domain email.',
                    points: [
                      'Free Forever plan for up to 5 custom domain mailboxes',
                      'Dedicated mobile app & web interface',
                      'Simple SMTP relay credentials for in-app sending'
                    ]
                  },
                  {
                    id: 'cloudflare_resend' as const,
                    name: 'Cloudflare + Resend API',
                    tag: 'Free Developer Stack',
                    price: '100% Free Tier',
                    desc: 'Cloudflare routes inbound emails to your personal inbox; Resend sends outgoing VIP emails with verified domain SPF/DKIM.',
                    points: [
                      '3,000 free outgoing transactional emails/month',
                      'Inbound replies arrive in your personal inbox silently',
                      'Direct API key integration with PowerStage In-App Dispatch'
                    ]
                  }
                ].map(prov => (
                  <button
                    key={prov.id}
                    onClick={() => setSelectedProvider(prov.id)}
                    className={`text-left p-4 rounded-2xl border flex flex-col justify-between space-y-3 transition cursor-pointer ${
                      selectedProvider === prov.id
                        ? 'bg-amber-50 border-amber-400 shadow-sm ring-1 ring-amber-300'
                        : 'bg-white border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-xs text-slate-900">{prov.name}</span>
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-amber-100 text-amber-800">
                          {prov.tag}
                        </span>
                      </div>
                      <div className="text-xs font-mono font-semibold text-emerald-700">{prov.price}</div>
                      <p className="text-[11px] text-slate-600 leading-snug">{prov.desc}</p>
                      <ul className="text-[10px] space-y-1 text-slate-600 pt-1">
                        {prov.points.map((pt, i) => (
                          <li key={i} className="flex items-center gap-1.5">
                            <Check className="w-3 h-3 text-amber-600 shrink-0" />
                            <span>{pt}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div className="pt-2 border-t border-slate-200 flex items-center justify-between text-xs font-semibold">
                      <span className={selectedProvider === prov.id ? 'text-amber-700' : 'text-slate-500'}>
                        {selectedProvider === prov.id ? 'Active Selection' : 'Click to Select'}
                      </span>
                      {selectedProvider === prov.id && <CheckCircle2 className="w-4 h-4 text-amber-600" />}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* STEP 3: DNS CONFIGURATION GENERATOR */}
          {activeStep === 3 && (
            <div className="space-y-6 animate-fade-in">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="p-1 rounded-md bg-blue-50 text-blue-700 border border-blue-200 font-mono text-xs font-bold">STEP 3 OF 4</span>
                    <h3 className="text-base font-bold text-slate-900">Interactive DNS Records Generator</h3>
                  </div>
                  <p className="text-xs text-slate-600">
                    Copy these exact records into your DNS manager (Cloudflare or Namecheap) to ensure 100% inbox deliverability and prevent spoofing.
                  </p>
                </div>

                <button
                  onClick={handleVerifyLiveDns}
                  disabled={isVerifyingDns}
                  className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-bold text-xs flex items-center gap-2 transition cursor-pointer shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isVerifyingDns ? 'animate-spin' : ''}`} />
                  <span>{isVerifyingDns ? 'Querying Live DNS...' : 'Query Live DNS (DoH)'}</span>
                </button>
              </div>

              {/* Status Banner from live DoH query */}
              {dnsVerificationStatus === 'verified' && (
                <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-center justify-between animate-fade-in">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    <span className="font-semibold">Live DNS Verified for {targetDomain}: {dnsAuditMessage}</span>
                  </div>
                </div>
              )}
              {dnsVerificationStatus === 'failed' && (
                <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center justify-between animate-fade-in">
                  <div className="flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                    <span className="font-semibold">Live DNS Audit for {targetDomain}: {dnsAuditMessage}</span>
                  </div>
                </div>
              )}

              {/* DNS Table */}
              <div className="rounded-2xl border overflow-hidden bg-white border-slate-200">
                <table className="w-full text-left text-xs font-mono">
                  <thead className="border-b text-[11px] uppercase bg-slate-100 border-slate-200 text-slate-600">
                    <tr>
                      <th className="p-3">Type</th>
                      <th className="p-3">Host / Name</th>
                      <th className="p-3">Value / Target</th>
                      <th className="p-3">Priority / TTL</th>
                      <th className="p-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y text-[11px] divide-slate-200 text-slate-800">
                    {selectedProvider === 'workspace' && [
                      { type: 'MX', host: '@', val: 'ASPMX.L.GOOGLE.COM', prio: '1' },
                      { type: 'MX', host: '@', val: 'ALT1.ASPMX.L.GOOGLE.COM', prio: '5' },
                      { type: 'MX', host: '@', val: 'ALT2.ASPMX.L.GOOGLE.COM', prio: '5' },
                      { type: 'TXT', host: '@', val: 'v=spf1 include:_spf.google.com ~all', prio: 'SPF' },
                      { type: 'TXT', host: 'google._domainkey', val: 'v=DKIM1; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA3f7...', prio: 'DKIM' },
                      { type: 'TXT', host: '_dmarc', val: `v=DMARC1; p=quarantine; rua=mailto:dmarc@${targetDomain}; pct=100;`, prio: 'DMARC' },
                    ].map((row, idx) => (
                      <tr key={idx} className="hover:bg-slate-50">
                        <td className="p-3 font-bold text-amber-700">{row.type}</td>
                        <td className="p-3 text-blue-700">{row.host}</td>
                        <td className="p-3 max-w-[280px] truncate select-all">{row.val}</td>
                        <td className="p-3 text-slate-500">{row.prio}</td>
                        <td className="p-3 text-right">
                          <button
                            onClick={() => handleCopy(`dns-${idx}`, row.val)}
                            className="px-2.5 py-1 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 text-[10px] font-sans font-semibold transition cursor-pointer inline-flex items-center gap-1"
                          >
                            {copiedKey === `dns-${idx}` ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3 text-slate-500" />}
                            <span>{copiedKey === `dns-${idx}` ? 'Copied' : 'Copy'}</span>
                          </button>
                        </td>
                      </tr>
                    ))}

                    {selectedProvider === 'zoho' && [
                      { type: 'MX', host: '@', val: 'mx.zoho.com', prio: '10' },
                      { type: 'MX', host: '@', val: 'mx2.zoho.com', prio: '20' },
                      { type: 'TXT', host: '@', val: 'v=spf1 include:zoho.com ~all', prio: 'SPF' },
                      { type: 'TXT', host: 'zoho._domainkey', val: 'v=DKIM1; k=rsa; p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQC3r...', prio: 'DKIM' },
                      { type: 'TXT', host: '_dmarc', val: `v=DMARC1; p=quarantine; rua=mailto:dmarc@${targetDomain}; pct=100;`, prio: 'DMARC' },
                    ].map((row, idx) => (
                      <tr key={idx} className="hover:bg-slate-50">
                        <td className="p-3 font-bold text-amber-700">{row.type}</td>
                        <td className="p-3 text-blue-700">{row.host}</td>
                        <td className="p-3 max-w-[280px] truncate select-all">{row.val}</td>
                        <td className="p-3 text-slate-500">{row.prio}</td>
                        <td className="p-3 text-right">
                          <button
                            onClick={() => handleCopy(`dns-z-${idx}`, row.val)}
                            className="px-2.5 py-1 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 text-[10px] font-sans font-semibold transition cursor-pointer inline-flex items-center gap-1"
                          >
                            {copiedKey === `dns-z-${idx}` ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3 text-slate-500" />}
                            <span>{copiedKey === `dns-z-${idx}` ? 'Copied' : 'Copy'}</span>
                          </button>
                        </td>
                      </tr>
                    ))}

                    {selectedProvider === 'cloudflare_resend' && [
                      { type: 'MX', host: '@', val: 'isaac.mx.cloudflare.net', prio: '87' },
                      { type: 'MX', host: '@', val: 'linda.mx.cloudflare.net', prio: '17' },
                      { type: 'TXT', host: '@', val: 'v=spf1 include:spf.protection.cloudflare.net include:resend.com ~all', prio: 'SPF' },
                      { type: 'TXT', host: 'resend._domainkey', val: 'p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQD29Kq...', prio: 'DKIM' },
                      { type: 'TXT', host: '_dmarc', val: `v=DMARC1; p=quarantine; rua=mailto:dmarc@${targetDomain}; pct=100;`, prio: 'DMARC' },
                    ].map((row, idx) => (
                      <tr key={idx} className="hover:bg-slate-50">
                        <td className="p-3 font-bold text-amber-700">{row.type}</td>
                        <td className="p-3 text-blue-700">{row.host}</td>
                        <td className="p-3 max-w-[280px] truncate select-all">{row.val}</td>
                        <td className="p-3 text-slate-500">{row.prio}</td>
                        <td className="p-3 text-right">
                          <button
                            onClick={() => handleCopy(`dns-cr-${idx}`, row.val)}
                            className="px-2.5 py-1 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 text-[10px] font-sans font-semibold transition cursor-pointer inline-flex items-center gap-1"
                          >
                            {copiedKey === `dns-cr-${idx}` ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3 text-slate-500" />}
                            <span>{copiedKey === `dns-cr-${idx}` ? 'Copied' : 'Copy'}</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* STEP 4: GMAIL "SEND MAIL AS" ALIAS GUIDE */}
          {activeStep === 4 && (
            <div className="space-y-6 animate-fade-in">
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <span className="p-1 rounded-md bg-blue-50 text-blue-700 border border-blue-200 font-mono text-xs font-bold">STEP 4 OF 4</span>
                  <h3 className="text-base font-bold text-slate-900">Configure Gmail &quot;Send As&quot; Alias (Zero Personal Leak)</h3>
                </div>
                <p className="text-xs leading-relaxed text-slate-600">
                  Follow these 7 quick steps in your personal Gmail account. This allows you to compose and send emails directly inside Gmail where the recipient sees <strong>&quot;From: PowerStage Pro VIP &lt;vip@{targetDomain}&gt;&quot;</strong>, keeping <span className="font-mono text-amber-700 font-semibold">elnickoelburke@gmail.com</span> completely invisible.
                </p>
              </div>

              {/* Step by step cards */}
              <div className="space-y-3">
                {[
                  {
                    num: '01',
                    title: 'Open Gmail Accounts Settings',
                    instruction: 'In your personal Gmail, click the Gear icon (Settings) in the top-right → click "See all settings" → switch to the "Accounts and Import" tab.'
                  },
                  {
                    num: '02',
                    title: 'Add New Sending Address',
                    instruction: 'Scroll down to the "Send mail as:" section and click "Add another email address". A popup window will appear.'
                  },
                  {
                    num: '03',
                    title: 'Enter Business Name & VIP Address',
                    instruction: `Enter Name: "PowerStage Pro VIP Accounts" and Email address: "vip@${targetDomain}". Check the box "Treat as an alias" and click "Next Step".`
                  },
                  {
                    num: '04',
                    title: 'Enter SMTP Relay Credentials',
                    instruction: `SMTP Server: smtp.gmail.com (or your provider's SMTP server). Port: 587 (TLS). Username: your Google Workspace or Zoho username. Password: your 16-character Google App Password.`
                  },
                  {
                    num: '05',
                    title: 'Verify Confirmation Code',
                    instruction: `Check your inbox at vip@${targetDomain} for the 6-digit confirmation code sent by Gmail, paste it into the verification box, and click "Verify".`
                  },
                  {
                    num: '06',
                    title: 'Set Default Reply Behavior',
                    instruction: 'Back in Gmail Accounts Settings, under "When replying to a message:", select "Reply from the same address the message was sent to".'
                  },
                  {
                    num: '07',
                    title: 'Ready to Dispatch!',
                    instruction: `Whenever composing an email in Gmail, simply click the "From:" dropdown and select "PowerStage Pro VIP Accounts <vip@${targetDomain}>". Recipients will never see your personal email address!`
                  }
                ].map(item => (
                  <div
                    key={item.num}
                    className="p-4 rounded-2xl border flex items-start gap-4 bg-white border-slate-200 shadow-xs"
                  >
                    <div className="w-8 h-8 rounded-xl bg-amber-50 border border-amber-200 text-amber-700 font-mono text-xs font-bold flex items-center justify-center shrink-0">
                      {item.num}
                    </div>
                    <div className="space-y-1">
                      <h4 className="text-xs font-bold text-slate-900">{item.title}</h4>
                      <p className="text-xs leading-relaxed text-slate-600">
                        {item.instruction}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer Controls */}
        <div className="px-6 py-4 border-t flex items-center justify-between shrink-0 border-slate-200 bg-slate-50">
          <div className="flex items-center gap-2">
            {activeStep > 1 && (
              <button
                onClick={() => setActiveStep(prev => prev - 1)}
                className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                Previous Step
              </button>
            )}
          </div>

          <div className="flex items-center gap-3">
            {activeStep < 4 ? (
              <button
                onClick={() => setActiveStep(prev => prev + 1)}
                className="px-5 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold flex items-center gap-1.5 shadow-md shadow-amber-600/20 transition cursor-pointer"
              >
                <span>Continue to Step {activeStep + 1}</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            ) : (
              <button
                onClick={() => {
                  onUpdateSenderEmail?.(`vip@${targetDomain}`);
                  onClose();
                }}
                className="px-6 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 shadow-md shadow-emerald-600/20 transition cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>Complete Setup &amp; Activate vip@{targetDomain}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
