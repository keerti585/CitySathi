import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

from bson import ObjectId

from app.main import app
from app.services import auth_service


class CitizenProfileTests(unittest.TestCase):
    def test_existing_profile_routes_are_registered(self):
        registered_routes = app.openapi()["paths"]

        self.assertIn("/api/users/me", registered_routes)
        self.assertIn("get", registered_routes["/api/users/me"])
        self.assertIn("put", registered_routes["/api/users/me"])

    def test_profile_response_maps_mongo_user_fields(self):
        user = {
            "_id": ObjectId(),
            "role": "citizen",
            "name": "A Citizen",
            "email": "citizen@example.com",
            "phone": "1234567890",
            "address": "Main Street",
        }

        profile = auth_service.get_citizen_profile(user)

        self.assertEqual(profile["full_name"], "A Citizen")
        self.assertEqual(profile["email"], "citizen@example.com")
        self.assertEqual(profile["phone"], "1234567890")
        self.assertEqual(profile["address"], "Main Street")

    def test_profile_update_targets_authenticated_user_id(self):
        user_id = ObjectId()
        user = {
            "_id": user_id,
            "role": "citizen",
            "name": "Old Name",
            "email": "citizen@example.com",
        }
        updated_user = {
            **user,
            "name": "New Name",
            "phone": "1234567890",
            "address": "New Address",
        }
        collection = Mock()
        collection.update_one.return_value = SimpleNamespace(matched_count=1)
        collection.find_one.return_value = updated_user

        with patch.object(auth_service, "users_collection", collection):
            profile = auth_service.update_citizen_profile(
                user=user,
                name="New Name",
                phone="1234567890",
                address="New Address",
            )

        collection.update_one.assert_called_once()
        query, update = collection.update_one.call_args.args
        self.assertEqual(query, {"_id": user_id, "role": "citizen"})
        self.assertEqual(update["$set"]["name"], "New Name")
        self.assertEqual(update["$set"]["phone"], "1234567890")
        self.assertEqual(update["$set"]["address"], "New Address")
        self.assertEqual(profile["full_name"], "New Name")


if __name__ == "__main__":
    unittest.main()
