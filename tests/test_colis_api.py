import hashlib

from odoo.tests.common import HttpCase, tagged


@tagged("post_install", "-at_install")
class TestColisApi(HttpCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.origin = cls.env["system.confirmation.origin"].create({"name": "API origin"})
        cls.other_origin = cls.env["system.confirmation.origin"].create({"name": "API other origin"})
        cls.token = "a" * 43
        cls.other_token = "b" * 43
        params = cls.env["ir.config_parameter"].sudo()
        for token, origin in ((cls.token, cls.origin), (cls.other_token, cls.other_origin)):
            digest = hashlib.sha256(token.encode()).hexdigest()
            params.set_param("system_confirmation.colis_api_token." + digest, str(origin.id))
        city = cls.env["system.confirmation.villes"].create({"name": "API city", "code": "995"})
        client = cls.env["system.confirmation.client"].create({
            "name": "API customer", "telephone": "0600000995",
            "adresse": "API address", "ville": city.id,
        })
        product = cls.env["product.product"].create({
            "name": "API product", "default_code": "API-SKU", "list_price": 12,
        })
        cls.order = cls.env["system.confirmation.colis"].create({
            "origin": cls.origin.id, "client": client.id, "amount": 24,
            "items_line_ids": [(0, 0, {"product_id": product.id, "quantity": 2})],
        })
        cls.other_order = cls.env["system.confirmation.colis"].create({
            "origin": cls.other_origin.id, "client": client.id,
        })
        cls.archived = cls.env["system.confirmation.colis"].create({
            "origin": cls.origin.id, "active": False,
        })

    def get_colis(self, token=None, query=""):
        headers = {"Authorization": "Bearer " + token} if token else {}
        return self.url_open("/api/colis" + query, headers=headers)

    def test_origin_isolation_and_json_fields(self):
        response = self.get_colis(self.token, "?origin=%s" % self.other_origin.id)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["Cache-Control"], "no-store")
        data = response.json()
        self.assertEqual(data["origin"], self.origin.name)
        self.assertEqual([item["id"] for item in data["colis"]], [self.order.id])
        item = data["colis"][0]
        self.assertEqual(item["amount"], 24)
        self.assertEqual(item["client"]["telephone"], "0600000995")
        self.assertEqual(item["client"]["city"], "API city")
        self.assertEqual(item["products"][0]["reference"], "API-SKU")
        self.assertEqual(item["products"][0]["quantity"], 2)
        self.assertNotIn("cost_price", item["products"][0])
        other = self.get_colis(self.other_token).json()
        self.assertEqual([item["id"] for item in other["colis"]], [self.other_order.id])

    def test_authentication_and_revocation(self):
        self.assertEqual(self.get_colis().status_code, 401)
        self.assertEqual(self.get_colis("x" * 43).status_code, 401)
        self.assertEqual(self.url_open("/api/colis?token=" + self.token).status_code, 401)
        digest = hashlib.sha256(self.token.encode()).hexdigest()
        self.env["ir.config_parameter"].sudo().set_param(
            "system_confirmation.colis_api_token." + digest, False
        )
        self.assertEqual(self.get_colis(self.token).status_code, 401)

    def test_pagination_and_validation(self):
        second = self.env["system.confirmation.colis"].create({"origin": self.origin.id})
        first_page = self.get_colis(self.token, "?limit=1").json()
        self.assertEqual(first_page["colis"][0]["id"], second.id)
        self.assertTrue(first_page["has_more"])
        second_page = self.get_colis(self.token, "?limit=1&offset=1").json()
        self.assertEqual(second_page["colis"][0]["id"], self.order.id)
        self.assertFalse(second_page["has_more"])
        for query in ("?limit=0", "?limit=101", "?offset=-1", "?limit=abc", "?offset=2147483648"):
            self.assertEqual(self.get_colis(self.token, query).status_code, 400)
