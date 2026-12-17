import { RwcWorkspace } from '@/components/RwcWorkspace';
import { TeacherAuthGate } from '@/components/TeacherAuthGate';

export default function HomePage() {
  return (
    <main className="min-h-screen bg-slate-50">
      <TeacherAuthGate>
        <RwcWorkspace />
      </TeacherAuthGate>
    </main>
  );
}
