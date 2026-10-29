import { createBrowserRouter, Navigate } from 'react-router-dom';
import ToMaterialsHub from './pages/production/ToMaterialsHub';
import Layout from './components/common/Layout';
import ProtectedRoute from './components/common/ProtectedRoute';
import PurchaseLayout from './pages/admin/PurchaseLayout';
// 첫 화면(로그인)은 정적 — 지연 로딩 시 첫 진입만 느려지므로 제외
import LoginPage from './pages/LoginPage';
import SetPasswordPage from './pages/SetPasswordPage';

// 나머지 페이지는 지연 로딩 — routerPages.js 참조.
import {
  DashboardPage,
  AttendancePage,
  AttendanceHistoryPage,
  LeaveRequestPage,
  LeaveHistoryPage,
  LeaveBalancePage,
  TeamReportsPage,
  ManageTeamPage,
  MyProjectsPage,
  ReportsPage,
  UnassignedReportPage,
  OutsourceManagementPage,
  SiteManagementPage,
  EventManagementPage,
  LeaveManagementPage,
  TotalClosingPage,
  MarginClosingPage,
  VehicleLogPage,
  PurchaseDetailPage,
  SupplierManagementPage,
  QuotePage,
  QuoteFormPage,
  PurchaseItemPage,
  StockPage,
  BomPage,
  BomDetailPage,
  PurchaseTrashPage,
  PurchaseListPage,
  PurchaseClosedPage,
  StaffHubPage,
  TrashPage,
  QualityPage,
  QualityDefectsPage,
  QualitySheetPage,
  ProductionPage,
  MaterialsHubPage,
  DefectsPage,
  WorkspaceSelectPage,
  MailSendPage,
  PaymentPage,
  SiteListPage,
  SiteClosingPage,
  FileLibraryPage,
  WorkRulesPage,
} from './routerPages';

const router = createBrowserRouter([
  { path: '/login', element: <LoginPage /> },
  { path: '/set-password', element: <SetPasswordPage /> },
  { path: '/', element: <Navigate to="/dashboard" replace /> },
  {
    element: <ProtectedRoute />,
    children: [
      { path: '/workspace', element: <WorkspaceSelectPage /> },
      {
        // 앱 껍데기(머리줄·사이드바)는 하나만 — 권한 묶음마다 따로 두었더니 생산 → 관리자처럼 묶음을
        // 건너 옮길 때 껍데기가 통째로 다시 그려져 깜빡였다 (2026-10-20 대표님 「화면 이전 잔상」).
        // 권한 검사는 그 안에서 묶음별 ProtectedRoute 가 그대로 한다.
        element: <Layout />,
        children: [
          { path: '/dashboard', element: <DashboardPage /> },
          { path: '/attendance', element: <AttendancePage /> },
          { path: '/attendance/history', element: <AttendanceHistoryPage /> },
          { path: '/leave', element: <LeaveRequestPage /> },
          { path: '/leave/history', element: <LeaveHistoryPage /> },
          { path: '/leave/balance', element: <LeaveBalancePage /> },
          { path: '/sites', element: <SiteListPage /> },
          { path: '/sites/:siteId/:year/:month', element: <SiteClosingPage /> },
          { path: '/manage/team', element: <ManageTeamPage /> },
          { path: '/library', element: <FileLibraryPage /> },
          // 취업규칙 — 전 직원 열람 (2026-10-06 대표님)
          { path: '/rules', element: <WorkRulesPage /> },
          { path: '/production', element: <ProductionPage /> },
          // 자재 허브 — 호기 체크·도급 배정·부족 집계 한 화면 (2026-09-05 안 B 2단계). 옛 주소는 넘긴다
          { path: '/production/materials', element: <MaterialsHubPage /> },
          { path: '/production/defects', element: <DefectsPage /> },
          { path: '/production/:panelId/materials', element: <ToMaterialsHub tab="check" /> },
          { path: '/production/shortage', element: <ToMaterialsHub tab="shortage" /> },
          { path: '/production/paid-sets', element: <ToMaterialsHub tab="check" /> },
          { path: '/quality', element: <QualityPage /> },
          { path: '/quality/defects', element: <QualityDefectsPage /> },
          { path: '/quality/sheet/:formKey/:id', element: <QualitySheetPage /> },
          {
            element: <ProtectedRoute allowedRoles={['admin', 'manager']} />,
            children: [
              { path: '/manage/leave', element: <TeamReportsPage /> },
              { path: '/manage/my-projects', element: <MyProjectsPage /> },
            ],
          },
          {
            // 구매 탭 — 관리자 + 「구매 권한」을 켠 직원. 결제·메일 발송은 관리자 블록에 그대로 둔다.
            element: <ProtectedRoute requirePurchase />,
            children: [
              {
                path: '/admin/purchase',
                element: <PurchaseLayout />,
                children: [
                  { index: true, element: <PurchaseListPage /> },
                  { path: 'bom', element: <BomPage /> },
                  { path: 'bom/:projectId', element: <BomDetailPage /> },
                  { path: 'suppliers', element: <SupplierManagementPage /> },
                  {
                    path: 'quotes',
                    children: [
                      { index: true, element: <QuotePage /> },
                      { path: 'new', element: <QuoteFormPage /> },
                      { path: ':quoteId', element: <QuoteFormPage /> },
                    ],
                  },
                  { path: 'items', element: <PurchaseItemPage /> },
                  { path: 'stock', element: <StockPage /> },
                  { path: 'trash', element: <PurchaseTrashPage /> },
                  { path: 'closed', element: <PurchaseClosedPage /> },
                  { path: ':id', element: <PurchaseDetailPage /> },
                ],
              },
            ],
          },
          {
            // 마감 리스트 — 관리자만이 아니라 대표·부사장, 구매 권한자도 본다 (2026-10-28)
            element: <ProtectedRoute requireApproveAll orPurchase />,
            children: [{ path: '/admin/margin-closing', element: <MarginClosingPage /> }],
          },
          {
            element: <ProtectedRoute allowedRoles={['admin']} />,
            children: [
              { path: '/admin/users', element: <StaffHubPage /> },
              { path: '/admin/sites', element: <SiteManagementPage /> },
              { path: '/admin/reports', element: <ReportsPage /> },
              { path: '/admin/unassigned', element: <UnassignedReportPage /> },
              { path: '/admin/outsource', element: <OutsourceManagementPage /> },
              { path: '/admin/events', element: <EventManagementPage /> },
              { path: '/admin/leaves', element: <LeaveManagementPage /> },
              { path: '/admin/total-closing', element: <TotalClosingPage /> },
              { path: '/admin/vehicle-log', element: <VehicleLogPage /> },
              { path: '/admin/trash', element: <TrashPage /> },
              { path: '/admin/mail', element: <MailSendPage /> },
              { path: '/admin/payment', element: <PaymentPage /> },
            ],
          },
        ],
      },
    ],
  },
]);

export default router;
