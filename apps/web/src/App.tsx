import type {
	ActivityListItem,
	CrossTrainingSession,
	ParsedActivity,
} from "@fit-analyzer/shared";
import {
	lazy,
	Suspense,
	useCallback,
	useEffect,
	useState,
	type ComponentType,
} from "react";
import { Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { ActivityHistory } from "./components/ActivityHistory";
import { BuildFooter } from "./components/BuildFooter";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { Header } from "./components/Header";
import { InstallPrompt } from "./components/InstallPrompt";
import { MobileTabBar, Sidebar } from "./components/Navbar";
import { PageLoader } from "./components/PageLoader";
import { useUnreadCheckins } from "./hooks/useUnreadCheckins";
import type { UserInfo } from "./lib/api";
import {
	deleteActivity,
	fetchActivities,
	fetchCurrentUser,
	fetchTrainingSessions,
	saveActivityToServer,
} from "./lib/api";

/** `lazy` for the named exports this app uses. */
function lazyPage<K extends string, P>(
	load: () => Promise<Record<K, ComponentType<P>>>,
	name: K,
) {
	return lazy(() => load().then((m) => ({ default: m[name] })));
}

const ActivityPage = lazyPage(
	() => import("./pages/ActivityPage"),
	"ActivityPage",
);
const FileDropZone = lazyPage(
	() => import("./components/FileDropZone"),
	"FileDropZone",
);
const TrainerView = lazyPage(
	() => import("./components/TrainerView"),
	"TrainerView",
);
const StatsPage = lazyPage(() => import("./pages/StatsPage"), "StatsPage");
const TrainingPlanPage = lazyPage(
	() => import("./pages/TrainingPlanPage"),
	"TrainingPlanPage",
);
const InboxPage = lazyPage(() => import("./pages/InboxPage"), "InboxPage");
const EventsPage = lazyPage(() => import("./pages/EventsPage"), "EventsPage");
const SettingsPage = lazyPage(
	() => import("./pages/SettingsPage"),
	"SettingsPage",
);

function App() {
	const navigate = useNavigate();
	const { pathname } = useLocation();
	const { unreadCount } = useUnreadCheckins();

	const [activities, setActivities] = useState<ActivityListItem[]>([]);
	const [sessions, setSessions] = useState<CrossTrainingSession[]>([]);
	const [historyLoading, setHistoryLoading] = useState(true);
	const [user, setUser] = useState<UserInfo | null>(null);

	useEffect(() => {
		fetchCurrentUser().then(setUser);
	}, []);

	const loadActivities = useCallback(async () => {
		setHistoryLoading(true);
		try {
			const [list, sessionList] = await Promise.all([
				fetchActivities(),
				fetchTrainingSessions().catch((err) => {
					console.error("Failed to fetch training sessions:", err);
					return [] as CrossTrainingSession[];
				}),
			]);
			setActivities(list);
			setSessions(sessionList);
		} catch (err) {
			console.error("Failed to fetch activities:", err);
		} finally {
			setHistoryLoading(false);
		}
	}, []);

	useEffect(() => {
		void loadActivities();
	}, [loadActivities]);

	const handleFileParsed = useCallback(
		async (data: ParsedActivity) => {
			const id = await saveActivityToServer(data);
			navigate(`/activity/${id}`);
			void loadActivities();
		},
		[navigate, loadActivities],
	);

	const handleSelectActivity = useCallback(
		(id: string) => navigate(`/activity/${id}`),
		[navigate],
	);

	const handleDeleteActivity = useCallback(async (id: string) => {
		try {
			await deleteActivity(id);
			setActivities((prev) => prev.filter((a) => a.id !== id));
		} catch (err) {
			console.error("Failed to delete activity:", err);
		}
	}, []);

	const handleUploadNew = useCallback(() => {
		navigate("/upload");
	}, [navigate]);

	return (
		<div className="h-dvh flex bg-[#101114] overflow-hidden">
			<Sidebar
				onUploadNew={handleUploadNew}
				user={user}
				unreadCount={unreadCount}
			/>

			<div className="flex min-w-0 flex-1 flex-col overflow-hidden">
				<Header
					onUploadNew={handleUploadNew}
					user={user}
					unreadCount={unreadCount}
				/>

				<main className="flex min-h-0 flex-1 flex-col overflow-hidden">
					<ErrorBoundary resetKey={pathname}>
						<Suspense fallback={<PageLoader />}>
							<Routes>
								<Route
									path="/"
									element={
										<ActivityHistory
											activities={activities}
											sessions={sessions}
											loading={historyLoading}
											onSelect={handleSelectActivity}
											onDelete={handleDeleteActivity}
											onUploadNew={handleUploadNew}
										/>
									}
								/>
								<Route
									path="/upload"
									element={<FileDropZone onFileParsed={handleFileParsed} />}
								/>
								<Route path="/activity/:id" element={<ActivityPage />} />
								<Route
									path="/trainer/:threadId?"
									element={<TrainerView activityId="general" />}
								/>
								<Route path="/stats" element={<StatsPage />} />
								<Route path="/plan" element={<TrainingPlanPage />} />
								<Route path="/inbox" element={<InboxPage />} />
								<Route path="/events" element={<EventsPage />} />
								<Route
									path="/settings"
									element={
										<SettingsPage onActivitiesChanged={loadActivities} />
									}
								/>
							</Routes>
						</Suspense>
					</ErrorBoundary>
				</main>
				<InstallPrompt />
				<BuildFooter />
				<MobileTabBar unreadCount={unreadCount} />
			</div>
		</div>
	);
}

export default App;
