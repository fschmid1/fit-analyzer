import { healthDataDefinition, healthDataHandler } from "./healthData.js";
import {
	activityLookupDefinition,
	activityLookupHandler,
} from "./activityLookup.js";
import {
	analyzeIntervalsDefinition,
	analyzeIntervalsHandler,
} from "./analyzeIntervals.js";
import { cardiacDriftDefinition, cardiacDriftHandler } from "./cardiacDrift.js";
import {
	compareActivitiesDefinition,
	compareActivitiesHandler,
} from "./compareActivities.js";
import {
	eventCountdownDefinition,
	eventCountdownHandler,
} from "./eventCountdown.js";
import { powerCurveDefinition, powerCurveHandler } from "./powerCurve.js";
import { registerTool } from "./registry.js";
import {
	rideRecommendationDefinition,
	rideRecommendationHandler,
} from "./rideRecommendation.js";
import {
	segmentFinderDefinition,
	segmentFinderHandler,
} from "./segmentFinder.js";
import { trainingLoadDefinition, trainingLoadHandler } from "./trainingLoad.js";
import {
	trendAnalysisDefinition,
	trendAnalysisHandler,
} from "./trendAnalysis.js";
import {
	weatherHistoryDefinition,
	weatherHistoryHandler,
} from "./weatherHistory.js";
import { webFetchDefinition, webFetchHandler } from "./webFetch.js";
import {
	highlightChartDefinition,
	highlightChartHandler,
} from "./highlightChart.js";
import {
	workoutGeneratorDefinition,
	workoutGeneratorHandler,
} from "./workoutGenerator.js";
import { zoneAnalysisDefinition, zoneAnalysisHandler } from "./zoneAnalysis.js";
import {
	updateProfileDefinition,
	updateProfileHandler,
} from "./updateProfile.js";
import {
	setZonesDefinition,
	setZonesHandler,
	resetZonesDefinition,
	resetZonesHandler,
} from "./setZones.js";
import {
	syncTrainingPlanDefinition,
	syncTrainingPlanHandler,
	removePlannedWorkoutsDefinition,
	removePlannedWorkoutsHandler,
} from "./planSync.js";
import {
	recordTrainingNoteDefinition,
	recordTrainingNoteHandler,
} from "./recordTrainingNote.js";

let initialized = false;

export function initTools(): void {
	if (initialized) return;
	initialized = true;
	registerTool(webFetchDefinition, webFetchHandler);
	registerTool(activityLookupDefinition, activityLookupHandler);
	registerTool(trainingLoadDefinition, trainingLoadHandler);
	registerTool(weatherHistoryDefinition, weatherHistoryHandler);
	registerTool(powerCurveDefinition, powerCurveHandler);
	registerTool(eventCountdownDefinition, eventCountdownHandler);
	registerTool(zoneAnalysisDefinition, zoneAnalysisHandler);
	registerTool(analyzeIntervalsDefinition, analyzeIntervalsHandler);
	registerTool(compareActivitiesDefinition, compareActivitiesHandler);
	registerTool(segmentFinderDefinition, segmentFinderHandler);
	registerTool(trendAnalysisDefinition, trendAnalysisHandler);
	registerTool(workoutGeneratorDefinition, workoutGeneratorHandler);
	registerTool(cardiacDriftDefinition, cardiacDriftHandler);
	registerTool(rideRecommendationDefinition, rideRecommendationHandler);
	registerTool(highlightChartDefinition, highlightChartHandler);
	registerTool(updateProfileDefinition, updateProfileHandler);
	registerTool(setZonesDefinition, setZonesHandler);
	registerTool(resetZonesDefinition, resetZonesHandler);
	registerTool(healthDataDefinition, healthDataHandler);
	registerTool(syncTrainingPlanDefinition, syncTrainingPlanHandler);
	registerTool(removePlannedWorkoutsDefinition, removePlannedWorkoutsHandler);
	registerTool(recordTrainingNoteDefinition, recordTrainingNoteHandler);
}
