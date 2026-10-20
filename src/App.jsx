import { RouterProvider } from 'react-router-dom';
import { AuthProvider } from './contexts/AuthContext';
import { DialogProvider } from './components/common/DialogProvider';
import { UndoProvider } from './contexts/UndoContext';
import { UploadProvider } from './contexts/UploadContext';
import { CompanyInfoProvider } from './contexts/CompanyInfoContext';
import UploadDock from './components/common/UploadDock';
import router from './router';

export default function App() {
  return (
    <AuthProvider>
      <DialogProvider>
        <UndoProvider>
          <UploadProvider>
            <CompanyInfoProvider>
              {/* 화면을 옮길 때 새 화면 조각을 받는 동안 이전 화면을 띄워 두지 않는다 — 기본(전환 모드)은 이전 화면을
                  그대로 둬 잔상처럼 보였다. 끄면 그 사이는 「로딩 중」이 나온다 (2026-10-20 대표님) */}
              <RouterProvider router={router} unstable_useTransitions={false} />
              <UploadDock />
            </CompanyInfoProvider>
          </UploadProvider>
        </UndoProvider>
      </DialogProvider>
    </AuthProvider>
  );
}
