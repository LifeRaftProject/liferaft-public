"""Fictional local acceptance only. No FEMA field mapping or availability claim."""
import unittest


def summary(report, reported_at, received_at, now, observed=None):
    # Integer minutes on a fictional timeline. Nothing infers a live bed count.
    if report not in ("open", "closed") or any(type(t) is not int or t < 0 for t in (received_at, now)):
        raise ValueError("invalid listing")
    if received_at > now or (reported_at is not None and
                              (type(reported_at) is not int or not 0 <= reported_at <= received_at)):
        raise ValueError("inconsistent times")
    result = dict(reported=report, reported_at=reported_at, received_at=received_at,
                  current="unknown", available_spaces=None, observation=None)
    if observed is not None:
        status, at = observed
        if status not in ("open", "closed") or type(at) is not int or not 0 <= at <= now:
            raise ValueError("invalid observation")
        result["observation"] = (status, at)
    return result


class ShelterTimes(unittest.TestCase):
    def test_recent_copy_does_not_refresh_old_report(self):
        row = summary("open", 10, 99, 100)
        self.assertEqual(row["reported_at"], 10)
        self.assertEqual(row["received_at"], 99)
        self.assertEqual(row["current"], "unknown")
        self.assertIsNone(row["available_spaces"])

    def test_missing_report_time_is_not_receipt_time(self):
        self.assertIsNone(summary("closed", None, 20, 20)["reported_at"])

    def test_conflicting_observation_preserves_both_times_without_assuming_capacity(self):
        row = summary("open", 5, 7, 10, ("closed", 9))
        self.assertEqual((row["reported"], row["reported_at"]), ("open", 5))
        self.assertEqual(row["observation"], ("closed", 9))
        self.assertEqual(row["current"], "unknown")
        self.assertIsNone(row["available_spaces"])

    def test_inconsistent_timeline_held(self):
        for times in [(30, 15, 30), (10, 20, 19), (False, 1, 1), (0, 0, 1, ("open", 2))]:
            with self.assertRaises(ValueError):
                summary("open", *times)


if __name__ == "__main__":
    unittest.main()
