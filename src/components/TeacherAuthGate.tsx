'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { rwcDb } from '@/db/rwcDb';
import { seedGrade10EnglishScheme } from '@/db/seedGrade10English';
import { flushSyncQueue } from '@/db/syncWorker';
import { pullSchoolSchemesAndEntries, supabase } from '@/lib/supabaseClient';
import type { TeacherProfile, UserRole } from '@/types/rwc';

const StaffProfileContext = createContext<TeacherProfile | null>(null);

export function useStaffProfile(): TeacherProfile {
  const ctx = useContext(StaffProfileContext);
  if (!ctx) {
    throw new Error('useStaffProfile must be used inside TeacherAuthGate');
  }
  return ctx;
}

interface TeacherAuthGateProps {
  children: React.ReactNode;
}

export function TeacherAuthGate({ children }: TeacherAuthGateProps) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<TeacherProfile | null>(null);
  const [loading, setLoading] = useState(true);

  const [isSignUp, setIsSignUp] = useState(true);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authSubmitting, setAuthSubmitting] = useState(false);

  const [schoolCode, setSchoolCode] = useState('20401001');
  const [schoolName, setSchoolName] = useState('Chesir Secondary School');
  const [tscNumber, setTscNumber] = useState('');
  const [fullName, setFullName] = useState('M. Kiprop');
  const [department, setDepartment] = useState('Languages');
  const [subjectSpecialty, setSubjectSpecialty] = useState('English');
  const [role, setRole] = useState<UserRole>('teacher');
  const [profileSaving, setProfileSaving] = useState(false);

  const bindLocalDataAndSync = useCallback(async (teacherProfile: TeacherProfile) => {
    const schemeId = 'scheme-g10-eng-t1-2026';
    const existingCount = await rwcDb.schemes.count();
    if (existingCount === 0 && teacherProfile.role === 'teacher') {
      await seedGrade10EnglishScheme();
    }

    const scheme = await rwcDb.schemes.get(schemeId);
    if (scheme && scheme.teacherId === 'teacher-demo-01' && teacherProfile.role === 'teacher') {
      const now = new Date().toISOString();
      const updatedScheme = {
        ...scheme,
        schoolCode: teacherProfile.schoolCode,
        department: teacherProfile.department,
        teacherId: teacherProfile.id,
        teacherName: teacherProfile.fullName,
        updatedAt: now,
      };

      const entries = await rwcDb.lessonEntries.where('schemeId').equals(schemeId).toArray();

      await rwcDb.transaction('rw', rwcDb.schemes, rwcDb.lessonEntries, rwcDb.syncQueue, async () => {
        await rwcDb.schemes.put(updatedScheme);
        await rwcDb.syncQueue.put({
          id: `sync-scheme-${updatedScheme.id}`,
          entityType: 'scheme',
          entityId: updatedScheme.id,
          operation: 'upsert',
          payload: updatedScheme as unknown as Record<string, unknown>,
          retryCount: 0,
          createdAt: '1970-01-01T00:00:00.000Z',
          nextAttemptAt: now,
        });

        for (const entry of entries) {
          if (entry.syncStatus === 1) continue;
          const { syncStatus: _ignored, ...serverPayload } = entry;
          await rwcDb.syncQueue.put({
            id: `sync-lesson-${entry.id}`, entityType: 'lesson_entry', entityId: entry.id, operation: 'upsert', payload: serverPayload as unknown as Record<string, unknown>, retryCount: 0, createdAt: entry.updatedAt, nextAttemptAt: now, }); } }); }  if (navigator.onLine) { await flushSyncQueue(true); await pullSchoolSchemesAndEntries(); } }, []);  const loadProfile = useCallback( async (authUser: User) => { const { data, error } = await supabase .from('profiles') .select('id, school_code, school_name, tsc_number, full_name, department, subject_specialty, role') .eq('id', authUser.id) .maybeSingle();  if (!error && data) { const mapped: TeacherProfile = { id: data.id, schoolCode: data.school_code, schoolName: data.school_name, tscNumber: data.tsc_number ?? undefined, fullName: data.full_name, department: data.department, subjectSpecialty: data.subject_specialty ?? undefined, role: data.role as UserRole, }; setProfile(mapped); await bindLocalDataAndSync(mapped); } else { setProfile(null); } setLoading(false); }, [bindLocalDataAndSync] );  useEffect(() => { supabase.auth.getSession().then(({ data: { session } }) => { const currentUser = session?.user ?? null; setUser(currentUser); if (currentUser) { loadProfile(currentUser); } else { setLoading(false); } });  const { data: { subscription }, } = supabase.auth.onAuthStateChange((_event, session) => { const currentUser = session?.user ?? null; setUser(currentUser); if (currentUser) { setLoading(true); loadProfile(currentUser); } else { setProfile(null); setLoading(false); } });  return () => subscription.unsubscribe(); }, [loadProfile]);  const handleAuthSubmit = async (e: React.FormEvent) => { e.preventDefault(); setAuthSubmitting(true); setAuthError(null);  try { if (isSignUp) { const { error } = await supabase.auth.signUp({ email, password }); if (error) throw error; } else { const { error } = await supabase.auth.signInWithPassword({ email, password }); if (error) throw error; } } catch (err) { setAuthError( err && typeof err === 'object' && 'message' in err ? String((err as { message: unknown }).message) : 'Authentication failed.' ); } finally { setAuthSubmitting(false); } };  const handleCreateProfile = async (e: React.FormEvent) => { e.preventDefault(); if (!user) return; setProfileSaving(true); setAuthError(null);  try { const { error } = await supabase.from('profiles').upsert( { id: user.id, school_code: schoolCode.trim(), school_name: schoolName.trim(), tsc_number: tscNumber.trim() || null, full_name: fullName.trim(), department: department.trim(), subject_specialty: role === 'hos' ? subjectSpecialty.trim() || null : null, role, }, { onConflict: 'id' } );  if (error) throw error; await loadProfile(user); } catch (err) { setAuthError( err && typeof err === 'object' && 'message' in err ? String((err as { message: unknown }).message) : 'Failed to save staff profile.' ); } finally { setProfileSaving(false); } };  if (loading) { return ( <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4 text-sm text-slate-600"> Checking staff session... </div> ); }  if (!user) { return ( <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center p-4"> <form onSubmit={handleAuthSubmit} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm" > <div> <p className="text-xs font-semibold uppercase tracking-wide text-indigo-700"> Digital Record of Work Covered </p> <h1 className="mt-1 text-lg font-bold text-slate-900"> {isSignUp ? 'Create Staff Account' : 'Staff Sign In'} </h1> <p className="mt-1 text-xs text-slate-600"> Sign in once to sync your offline lesson records across Teacher, HoS, HoD &amp; Administration. </p> </div>  <label className="block"> <span className="text-xs font-semibold text-slate-700">School / Personal Email</span> <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="teacher@school.ac.ke" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900" /> </label>  <label className="block"> <span className="text-xs font-semibold text-slate-700">Password</span> <input type="password" required minLength={6} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Minimum 6 characters" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900" /> </label>  {authError && ( <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900"> {authError} </p> )}  <button type="submit" disabled={authSubmitting} className="w-full rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60" > {authSubmitting ? 'Please wait...' : isSignUp ? 'Create Account' : 'Sign In'} </button>  <button type="button" onClick={() => { setIsSignUp(!isSignUp); setAuthError(null); }} className="w-full text-center text-xs font-medium text-indigo-700 hover:underline" > {isSignUp ? 'Already have an account? Sign In' : 'First time here? Create Staff Account'} </button> </form> </div> ); }  if (!profile) { return ( <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center p-4"> <form onSubmit={handleCreateProfile} className="space-y-3.5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm" > <div> <p className="text-xs font-semibold uppercase tracking-wide text-indigo-700"> Staff Profile Setup </p> <h1 className="mt-1 text-lg font-bold text-slate-900">Link Your School &amp; Governance Role</h1> <p className="mt-1 text-xs text-slate-600"> Configures Teacher → HoS → HoD → Deputy Principal routing and QASO/TSC registers. </p> </div>  <div className="grid grid-cols-2 gap-2.5"> <label className="block"> <span className="text-xs font-semibold text-slate-700">MOE / KNEC Code</span> <input type="text" required value={schoolCode} onChange={(e) => setSchoolCode(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm text-slate-900" /> </label>  <label className="block"> <span className="text-xs font-semibold text-slate-700">TSC Number</span> <input type="text" value={tscNumber} onChange={(e) => setTscNumber(e.target.value)} placeholder="e.g. 654321" className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm text-slate-900" /> </label> </div>  <label className="block"> <span className="text-xs font-semibold text-slate-700">School Name</span> <input type="text" required value={schoolName} onChange={(e) => setSchoolName(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm text-slate-900" /> </label>  <label className="block"> <span className="text-xs font-semibold text-slate-700">Full Name (as on Register)</span> <input type="text" required value={fullName} onChange={(e) => setFullName(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm text-slate-900" /> </label>  <div className="grid grid-cols-2 gap-2.5"> <label className="block"> <span className="text-xs font-semibold text-slate-700">Department</span> <select value={department} onChange={(e) => setDepartment(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-900" > <option value="Languages">Languages</option> <option value="Mathematics">Mathematics</option> <option value="Sciences">Sciences</option> <option value="Humanities">Humanities</option> <option value="Technical & Creative">Technical &amp; Creative</option> </select> </label>  <label className="block"> <span className="text-xs font-semibold text-slate-700">Governance Role</span> <select value={role} onChange={(e) => setRole(e.target.value as UserRole)} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-900" > <option value="teacher">Subject Teacher</option> <option value="hos">Head of Subject (HoS)</option> <option value="hod">Head of Department (HoD)</option> <option value="deputy_principal">Deputy Principal</option> <option value="principal_or_qaso">Principal / QASO</option> </select> </label> </div>  {role === 'hos' && ( <label className="block"> <span className="text-xs font-semibold text-slate-700">Subject Specialty (for HoS)</span> <input type="text" required value={subjectSpecialty} onChange={(e) => setSubjectSpecialty(e.target.value)} placeholder="e.g. English, Kiswahili, Biology" className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm text-slate-900" /> </label> )}  {authError && ( <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800"> {authError} </p> )}  <button type="submit" disabled={profileSaving} className="w-full rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60" > {profileSaving ? 'Saving Profile...' : 'Save Profile & Open RWC'} </button> </form> </div> ); }  return ( <StaffProfileContext.Provider value={profile}> <div> <div className="no-print mx-auto flex max-w-4xl items-center justify-between px-4 pt-3 text-xs text-slate-600"> <span> <strong className="text-slate-900">{profile.fullName}</strong> ( {profile.role.replace('_', ' ').toUpperCase()} {profile.subjectSpecialty ? ` • ${profile.subjectSpecialty}` : ''}) •{' '}
            {profile.schoolName} ({profile.schoolCode})
          </span>
          <button
            type="button"
            onClick={() => supabase.auth.signOut()}
            className="font-semibold text-slate-700 hover:underline"
          >
            Sign out
          </button>
        </div>
        {children}
      </div>
    </StaffProfileContext.Provider>
  );
}