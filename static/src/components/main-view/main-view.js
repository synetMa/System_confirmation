/** @odoo-module **/

import { Component, onMounted, onWillStart, onWillUnmount, useState } from "@odoo/owl";
import { registry } from "@web/core/registry";
import { useService } from "@web/core/utils/hooks";

class CreationProcess extends Component {
    static template = "order_creation_process.main_view";

    setup() {
        this.orm = useService("orm");
        this.notification = useService("notification");
        this.searchTimer = null;
        this.searchVersion = 0;
        this.state = useState({
            tab: "create", step: 1, stepDirection: "next", origin: "", cities: [], products: [], cart: [],
            query: "", amount: "", customer: this.emptyCustomer(), orders: [], page: 0, hasMore: false,
            editingId: false, editingName: "", editCustomer: this.emptyCustomer(),
            editItems: [], originalItems: [], editAmount: "", originalAmount: null,
            busy: false, navigationVisible: false,
            loading: true, searching: false, errors: {}, ariaMessage: "",
            amountTouched: false, customerExists: false,
        });
        onWillStart(async () => {
            try {
                const [options, products, orders] = await Promise.all([
                    this.orm.call("system.confirmation.colis", "creation_options", []),
                    this.orm.call("system.confirmation.colis", "creation_products", [""]),
                    this.orm.call("system.confirmation.colis", "creation_orders", []),
                ]);
                const counts = new Map();
                for (const city of options.cities) {
                    const name = this.normalizeCity(city.name);
                    counts.set(name, (counts.get(name) || 0) + 1);
                }
                const cities = options.cities.map((city) => ({
                    ...city,
                    label: counts.get(this.normalizeCity(city.name)) > 1
                        ? `${city.name} (${city.code} · #${city.id})`
                        : city.name,
                }));
                Object.assign(this.state, {
                    origin: options.origin, cities, products,
                    orders: orders.orders, hasMore: orders.has_more,
                });
            } catch (error) {
                this.notifyError(error);
            } finally {
                this.state.loading = false;
            }
        });
        onMounted(() => document.body.classList.add("o_order_creator_fullscreen"));
        onWillUnmount(() => {
            clearTimeout(this.searchTimer);
            clearTimeout(this.announceTimer);
            document.body.classList.remove("o_order_creator_fullscreen");
        });
    }

    emptyCustomer() {
        return { name: "", phone: "", address: "", city: "", cityText: "" };
    }

    normalizeCity(value) {
        return (value || "").trim().toLocaleLowerCase();
    }

    onCityInput(customer, event) {
        this.clearError("city");
        customer.cityText = event.target.value;
        const match = this.state.cities.find(
            (city) => this.normalizeCity(city.label) === this.normalizeCity(customer.cityText)
        );
        customer.city = match ? String(match.id) : "";
    }

    notifyError(error) {
        this.notification.add(
            error?.data?.message || error?.message || "Une erreur s'est produite.",
            { type: "danger" }
        );
    }

    onProductImageError(event) {
        event.target.hidden = true;
    }

    announce(message) {
        this.state.ariaMessage = "";
        clearTimeout(this.announceTimer);
        this.announceTimer = setTimeout(() => {
            this.state.ariaMessage = message;
        }, 60);
    }

    clearError(field) {
        delete this.state.errors[field];
    }

    clearStockError(product) {
        product.stockError = "";
        product.stockWarning = "";
    }

    anyStockWarning() {
        return this.state.cart.some((item) => item.stockWarning);
    }

    onAmountInput() {
        this.state.amountTouched = true;
        this.clearError("amount");
    }

    async checkCustomerMatch(customer) {
        const phone = (customer.phone || "").trim();
        if (!phone) {
            this.state.customerExists = false;
            return;
        }
        try {
            this.state.customerExists = await this.orm.call(
                "system.confirmation.colis", "creation_customer_match", [phone]
            );
        } catch (error) {
            this.state.customerExists = false;
        }
    }

    toggleNavigation() {
        this.state.navigationVisible = !this.state.navigationVisible;
        document.body.classList.toggle("o_order_creator_fullscreen", !this.state.navigationVisible);
    }

    stateClass(state) {
        if (state === "delivered") return "o_order_creator__badge--success";
        if (["confirmed", "PICKED_UP", "PICKED_UP_RAMASSEUR", "Recu", "Expedie",
            "EN_VOYAGE", "Distribution", "CLIENT_INTERESE", "RELENCE_NEW_CLIENT"].includes(state)) {
            return "o_order_creator__badge--info";
        }
        if (["Pending", "WAITING_PICKUP", "Encours", "POSTPONED", "PROGRAMMER", "LATER",
            "NOANSWER", "DEUX", "TROIS", "QUATRE", "WAIT_RELANCE", "RETURNED_CLIENT"].includes(state)) {
            return "o_order_creator__badge--warning";
        }
        if (["Retourne", "UNREACHABLE", "INJOI", "ERR", "OUT_OF_AREA", "REFUSE", "DOUBLE"].includes(state)) {
            return "o_order_creator__badge--danger";
        }
        return "o_order_creator__badge--neutral";
    }

    onSearch(event) {
        this.state.query = event.target.value;
        this.state.searching = true;
        clearTimeout(this.searchTimer);
        const version = ++this.searchVersion;
        this.searchTimer = setTimeout(async () => {
            try {
                const products = await this.orm.call(
                    "system.confirmation.colis", "creation_products", [this.state.query]
                );
                if (version === this.searchVersion) {
                    this.state.products = products;
                }
            } catch (error) {
                this.notifyError(error);
            } finally {
                if (version === this.searchVersion) {
                    this.state.searching = false;
                }
            }
        }, 300);
    }

    async refreshProducts() {
        clearTimeout(this.searchTimer);
        const version = ++this.searchVersion;
        this.state.searching = true;
        try {
            const products = await this.orm.call(
                "system.confirmation.colis", "creation_products", [this.state.query]
            );
            if (version === this.searchVersion) {
                this.state.products = products;
            }
        } finally {
            if (version === this.searchVersion) {
                this.state.searching = false;
            }
        }
    }

    onSearchKeydown(event) {
        if (event.key !== "Enter" || !this.state.products.length) {
            return;
        }
        event.preventDefault();
        const product = this.state.products[0];
        if (this.state.tab === "editProducts") {
            this.addEditProduct(product);
            this.announce(`${product.name} ajouté au brouillon.`);
        } else {
            this.addItem(product);
        }
    }

    cartQuantity(productId) {
        const item = this.state.cart.find((line) => line.id === productId);
        return item ? Number(item.quantity) || 0 : 0;
    }

    addItem(product) {
        const item = this.state.cart.find((line) => line.id === product.id);
        let quantity = 1;
        if (item) {
            const current = Number(item.quantity);
            quantity = Number.isFinite(current) && current > 0 ? current + 1 : 1;
            item.quantity = quantity;
        } else {
            this.state.cart.push({ ...product, quantity: 1 });
        }
        this.announce(`${product.name} : ${quantity} dans le panier.`);
        if (this.state.step === 1) {
            document.getElementById("order-product-search")?.focus();
        }
    }

    removeItem(product) {
        const item = this.state.cart.find((line) => line.id === product.id);
        if (item) {
            const quantity = Number(item.quantity);
            if (!Number.isFinite(quantity) || quantity <= 1) {
                this.state.cart = this.state.cart.filter((line) => line.id !== product.id);
                this.announce(`${product.name} retiré du panier.`);
            } else {
                item.quantity = quantity - 1;
                this.announce(`${product.name} : ${quantity - 1} dans le panier.`);
            }
        }
    }

    lineTotal(line) {
        const quantity = Number(line.quantity);
        const price = Number(line.price ?? line.list_price ?? 0);
        if (!Number.isFinite(quantity) || !Number.isFinite(price)) {
            return 0;
        }
        return quantity * price;
    }

    cartTotal() {
        return this.state.cart.reduce((sum, line) => sum + this.lineTotal(line), 0);
    }

    amountDiverges() {
        if (!this.state.amountTouched || this.state.amount === "") {
            return false;
        }
        const amount = Number(this.state.amount);
        return Number.isFinite(amount) && Math.abs(amount - this.cartTotal()) > 0.009;
    }

    validCart() {
        return this.state.cart.every((item) =>
            item.quantity !== "" && Number.isFinite(Number(item.quantity)) && Number(item.quantity) > 0
        );
    }

    async nextStep() {
        if (this.state.busy) return;
        if (!this.state.cart.length) {
            this.notification.add("Ajoutez au moins un produit.", { type: "warning" });
            return;
        }
        if (!this.validCart()) {
            this.notification.add("Saisissez une quantité positive pour chaque produit.", { type: "warning" });
            return;
        }
        this.state.busy = true;
        try {
            const products = await this.orm.call(
                "system.confirmation.colis", "creation_products",
                ["", this.state.cart.map((item) => item.id)]
            );
            const byId = new Map(products.map((product) => [product.id, product]));
            for (const item of this.state.cart) {
                const product = byId.get(item.id);
                if (product) Object.assign(item, product);
            }
            let shortage = false;
            for (const item of this.state.cart) {
                const product = byId.get(item.id);
                item.stockError = "";
                item.stockWarning = "";
                if (!product) {
                    if (this.state.step === 2) {
                        item.stockError = "Produit retiré de la vente.";
                        this.announce(`${item.name} : produit retiré de la vente.`);
                        return;
                    }
                    continue;
                }
                if (this.state.step === 2 && product.is_storable && product.available_quantity === null) {
                    this.notification.add("Configurez l'emplacement d'expédition avant de commander.", { type: "warning" });
                    return;
                }
                if (this.state.step === 2 && product.is_storable && Number(item.quantity) > product.available_quantity) {
                    // Missing stock never blocks the order: it is created flagged out of stock.
                    item.stockWarning = `Rupture de stock : ${product.available_quantity} disponible(s). La commande sera créée en rupture de stock.`;
                    shortage = true;
                    this.announce(`${item.name} : rupture de stock, ${product.available_quantity} disponible(s).`);
                }
            }
            if (shortage) {
                this.notification.add(
                    "Certains produits sont en rupture de stock : la commande sera créée en rupture de stock.",
                    { type: "warning" }
                );
            }
            if (this.state.step === 2 && !this.state.amountTouched) {
                this.state.amount = this.cartTotal().toFixed(2);
            }
            this.state.stepDirection = "next";
            this.state.step = Math.min(3, this.state.step + 1);
        } catch (error) {
            this.notifyError(error);
        } finally {
            this.state.busy = false;
        }
    }

    previousStep() {
        this.state.errors = {};
        this.state.stepDirection = "back";
        this.state.step = Math.max(1, this.state.step - 1);
    }

    async refreshOrders() {
        const result = await this.orm.call(
            "system.confirmation.colis", "creation_orders", [this.state.page * 50]
        );
        this.state.orders = result.orders;
        this.state.hasMore = result.has_more;
    }

    async createOrder() {
        if (this.state.busy) return;
        const { customer, amount, cart } = this.state;
        const errors = {};
        if (!cart.length) {
            errors.cart = "Ajoutez au moins un produit.";
        } else if (!this.validCart()) {
            errors.cart = "Saisissez une quantité positive pour chaque produit.";
        }
        if (!customer.name.trim()) {
            errors.name = "Indiquez le nom du client.";
        }
        if (!customer.phone.trim()) {
            errors.phone = "Indiquez le numéro de téléphone.";
        }
        if (!customer.address.trim()) {
            errors.address = "Indiquez l'adresse de livraison.";
        }
        if (!customer.city) {
            errors.city = customer.cityText
                ? "Choisissez une ville dans la liste."
                : "Choisissez une ville.";
        }
        if (amount === "" || !Number.isFinite(Number(amount)) || Number(amount) < 0) {
            errors.amount = "Saisissez un montant valide.";
        }
        this.state.errors = errors;
        const fields = [
            ["amount", "order-amount"],
            ["name", "order-client-name"],
            ["phone", "order-client-phone"],
            ["city", "order-client-city"],
            ["address", "order-client-address"],
        ];
        const first = fields.find(([field]) => errors[field]);
        if (first) {
            this.announce(`Formulaire incomplet, ${Object.keys(errors).length} à corriger.`);
            document.getElementById(first[1])?.focus();
            return;
        }
        this.state.busy = true;
        const outOfStock = this.anyStockWarning();
        try {
            const order = await this.orm.call("system.confirmation.colis", "create_draft_order", [{
                client: customer, amount: Number(amount),
                items: cart.map((item) => ({ product_id: item.id, quantity: Number(item.quantity) })),
            }]);
            this.state.cart = [];
            this.state.customer = this.emptyCustomer();
            this.state.amount = "";
            this.state.amountTouched = false;
            this.state.customerExists = false;
            this.state.errors = {};
            this.state.step = 1;
            this.state.tab = "orders";
            this.state.page = 0;
            this.notification.add(
                outOfStock
                    ? `Commande ${order.name} créée en brouillon, en rupture de stock.`
                    : `Commande ${order.name} créée en brouillon.`,
                { type: outOfStock ? "warning" : "success" }
            );
            await this.refreshOrders();
        } catch (error) {
            this.notifyError(error);
        } finally {
            this.state.busy = false;
        }
    }

    editOrder(order) {
        this.state.editingId = order.id;
        this.state.errors = {};
        const city = this.state.cities.find((item) => item.id === order.client_city);
        this.state.editCustomer = {
            name: order.client_name, phone: order.client_phone,
            address: order.client_address, city: String(order.client_city || ""),
            cityText: city ? city.label : "",
        };
        this.state.tab = "edit";
    }

    async editProducts(order) {
        if (this.state.busy) return;
        this.state.busy = true;
        try {
            const lines = await this.orm.call(
                "system.confirmation.colis", "creation_order_lines", [order.id]
            );
            this.state.editingId = order.id;
            this.state.editingName = order.name;
            this.state.editAmount = String(order.amount);
            this.state.originalAmount = order.amount;
            this.state.originalItems = lines.map((line) => ({
                line_id: line.line_id, product_id: line.product_id, quantity: line.quantity,
            }));
            this.state.editItems = lines.map((line) => ({ ...line, key: `line-${line.line_id}` }));
            this.state.tab = "editProducts";
            this.state.query = "";
            await this.refreshProducts();
        } catch (error) {
            this.notifyError(error);
        } finally {
            this.state.busy = false;
        }
    }

    addEditProduct(product) {
        const line = this.state.editItems.find((item) => item.product_id === product.id);
        if (line) {
            line.quantity = Number(line.quantity) + 1;
        } else {
            this.state.editItems.push({
                key: `new-${product.id}`, line_id: false, product_id: product.id,
                name: product.name, default_code: product.default_code, quantity: 1,
            });
        }
    }

    changeEditQuantity(line, delta) {
        const quantity = Number(line.quantity) + delta;
        if (quantity <= 0) {
            this.removeEditProduct(line);
        } else {
            line.quantity = quantity;
        }
    }

    removeEditProduct(line) {
        this.state.editItems = this.state.editItems.filter((item) => item.key !== line.key);
    }

    async saveProducts() {
        if (this.state.busy) return;
        if (this.state.editAmount === "" || !Number.isFinite(Number(this.state.editAmount)) ||
            Number(this.state.editAmount) < 0) {
            this.notification.add("Saisissez un montant valide et positif ou nul.", { type: "warning" });
            return;
        }
        if (this.state.editItems.some((line) => !Number.isFinite(Number(line.quantity)) ||
            Number(line.quantity) <= 0)) {
            this.notification.add("Saisissez une quantité positive pour chaque produit.", { type: "warning" });
            return;
        }
        this.state.busy = true;
        try {
            const result = await this.orm.call("system.confirmation.colis", "update_draft_products", [
                this.state.editingId,
                this.state.editItems.map((line) => ({
                    line_id: line.line_id, product_id: line.product_id,
                    quantity: Number(line.quantity),
                })),
                this.state.originalItems,
                Number(this.state.editAmount),
                this.state.originalAmount,
            ]);
            const outOfStock = Boolean(result && result.out_of_stock);
            this.cancelEdit();
            this.notification.add(
                outOfStock
                    ? "Produits enregistrés : ce brouillon est en rupture de stock."
                    : "Produits et montant enregistrés.",
                { type: outOfStock ? "warning" : "success" }
            );
            await this.refreshOrders();
        } catch (error) {
            this.notifyError(error);
        } finally {
            this.state.busy = false;
        }
    }

    cancelEdit() {
        this.state.editCustomer = this.emptyCustomer();
        this.state.editItems = [];
        this.state.originalItems = [];
        this.state.editAmount = "";
        this.state.originalAmount = null;
        this.state.editingId = false;
        this.state.errors = {};
        this.state.tab = "orders";
    }

    async saveCustomer() {
        if (this.state.busy) return;
        if (!this.state.editCustomer.city) {
            this.notification.add("Choisissez une ville dans la liste.", { type: "warning" });
            return;
        }
        this.state.busy = true;
        try {
            await this.orm.call("system.confirmation.colis", "update_draft_customer", [
                this.state.editingId, this.state.editCustomer,
            ]);
            this.cancelEdit();
            this.notification.add("Informations du client enregistrées.", { type: "success" });
            await this.refreshOrders();
        } catch (error) {
            this.notifyError(error);
        } finally {
            this.state.busy = false;
        }
    }

    async showOrders() {
        this.state.tab = "orders";
        try {
            await this.refreshOrders();
        } catch (error) {
            this.notifyError(error);
        }
    }

    async changePage(delta) {
        this.state.page = Math.max(0, this.state.page + delta);
        try {
            await this.refreshOrders();
        } catch (error) {
            this.state.page -= delta;
            this.notifyError(error);
        }
    }

    async showCreate() {
        this.state.tab = "create";
        this.state.errors = {};
        try {
            await this.refreshProducts();
        } catch (error) {
            this.notifyError(error);
        }
    }
}

registry.category("actions").add("order_creation_process", CreationProcess);
