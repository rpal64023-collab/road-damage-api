def _upload(client, headers, image, **form):
    return client.post("/reports", headers=headers, files={"file": ("road.jpg", image, "image/jpeg")}, data=form)


def test_upload_runs_detection_and_saves(client, user_headers, sample_image):
    r = _upload(client, user_headers, sample_image, latitude="26.4499", longitude="80.3319")
    assert r.status_code == 201
    body = r.json()
    assert body["status"] == "pending" and body["latitude"] == 26.4499
    assert len(body["detections"]) >= 1
    assert body["detections"][0]["damage_class"] in {"Longitudinal", "Transverse", "Alligator", "Pothole"}
    assert body["inference_ms"] > 0


def test_annotated_image_is_served(client, user_headers, sample_image):
    rid = _upload(client, user_headers, sample_image).json()["id"]
    r = client.get(f"/reports/{rid}/image", headers=user_headers)
    assert r.status_code == 200 and r.headers["content-type"] == "image/jpeg"


def test_rejects_non_image_and_wrong_type(client, user_headers):
    r = client.post("/reports", headers=user_headers, files={"file": ("a.txt", b"hello", "text/plain")})
    assert r.status_code == 415
    r = client.post("/reports", headers=user_headers, files={"file": ("a.jpg", b"not an image", "image/jpeg")})
    assert r.status_code == 422


def test_rejects_invalid_coordinates(client, user_headers, sample_image):
    assert _upload(client, user_headers, sample_image, latitude="123").status_code == 422


def test_users_only_see_their_own_reports(client, user_headers, other_headers, sample_image):
    rid = _upload(client, user_headers, sample_image).json()["id"]
    assert client.get(f"/reports/{rid}", headers=other_headers).status_code == 404
    assert client.get("/reports", headers=other_headers).json()["total"] == 0
    assert client.get("/reports", headers=user_headers).json()["total"] == 1


def test_filter_and_pagination(client, user_headers, sample_image):
    for _ in range(3):
        _upload(client, user_headers, sample_image)
    page = client.get("/reports?limit=2&skip=0", headers=user_headers).json()
    assert page["total"] == 3 and len(page["items"]) == 2
    assert client.get("/reports?status=fixed", headers=user_headers).json()["total"] == 0
    assert client.get("/reports?damage_class=Alligator", headers=user_headers).json()["total"] >= 1
    assert client.get("/reports?damage_class=Banana", headers=user_headers).status_code == 422


def test_admin_updates_status_user_cannot(client, user_headers, admin_headers, sample_image):
    rid = _upload(client, user_headers, sample_image).json()["id"]
    assert client.patch(f"/reports/{rid}/status", json={"status": "fixed"}, headers=user_headers).status_code == 403
    r = client.patch(f"/reports/{rid}/status", json={"status": "in_repair"}, headers=admin_headers)
    assert r.status_code == 200 and r.json()["status"] == "in_repair"
    assert client.patch(f"/reports/{rid}/status", json={"status": "nope"}, headers=admin_headers).status_code == 422


def test_stats_admin_only(client, user_headers, admin_headers, sample_image):
    _upload(client, user_headers, sample_image)
    assert client.get("/stats", headers=user_headers).status_code == 403
    stats = client.get("/stats", headers=admin_headers).json()
    assert stats["total_reports"] == 1 and stats["by_status"]["pending"] == 1
    assert stats["total_detections"] == sum(stats["by_damage_class"].values())


def test_delete_report(client, user_headers, sample_image):
    rid = _upload(client, user_headers, sample_image).json()["id"]
    assert client.delete(f"/reports/{rid}", headers=user_headers).status_code == 204
    assert client.get(f"/reports/{rid}", headers=user_headers).status_code == 404


def test_thumbnail_is_smaller_than_original(client, user_headers, sample_image):
    rid = _upload(client, user_headers, sample_image).json()["id"]
    thumb = client.get(f"/reports/{rid}/image?thumbnail=true", headers=user_headers)
    full = client.get(f"/reports/{rid}/image", headers=user_headers)
    assert thumb.status_code == 200 and len(thumb.content) < len(full.content)


def test_admin_sees_owner_email(client, user_headers, admin_headers, sample_image):
    _upload(client, user_headers, sample_image)
    items = client.get("/reports", headers=admin_headers).json()["items"]
    assert items[0]["owner_email"] == "user@test.com"


def test_csv_export_admin_only(client, user_headers, admin_headers, sample_image):
    _upload(client, user_headers, sample_image)
    assert client.get("/reports/export.csv", headers=user_headers).status_code == 403
    r = client.get("/reports/export.csv", headers=admin_headers)
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/csv")
    lines = r.text.strip().splitlines()
    assert lines[0].startswith("id,reported_by") and "user@test.com" in lines[1]


def test_date_filter(client, user_headers, sample_image):
    _upload(client, user_headers, sample_image)
    assert client.get("/reports?date_from=2000-01-01T00:00:00", headers=user_headers).json()["total"] == 1
    assert client.get("/reports?date_from=2999-01-01T00:00:00", headers=user_headers).json()["total"] == 0
