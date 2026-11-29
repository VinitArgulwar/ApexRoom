import express from "express";
import * as meetingController from "../controller/meetingcontroller.js";
const router = express.Router();

router.post("/", meetingController.createMeeting);
router.post("/join", meetingController.joinMeeting);
router.get("/", meetingController.listMeetings);
router.get("/:meetingId", meetingController.getMeeting);
router.patch("/:meetingId/end", meetingController.endMeeting);
router.get("/:meetingId/summary", meetingController.getMeetingSummary);
router.post("/:meetingId/summary/regenerate", meetingController.regenerateMeetingSummary);
router.post("/:meetingId/recordings", meetingController.uploadRecording);
router.get("/:meetingId/recordings", meetingController.listRecordings);

export default router;
