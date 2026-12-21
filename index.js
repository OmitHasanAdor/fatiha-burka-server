const dotenv = require("dotenv");
dotenv.config();

const express = require("express");
const cors = require("cors");
const { MongoClient, ServerApiVersion, ObjectId } = require("mongodb");

const app = express();
const port = process.env.PORT || 5000;

app.use(
  cors({
    origin: process.env.CLIENT_URL || "*",
  })
);
app.use(express.json());

const uri = process.env.MONGO_DB_URI;
const client = new MongoClient(uri, {
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
  },
});

const run = async () => {
  try {
    await client.connect();
    const db = client.db(process.env.DB_NAME || "fatiha-burka-house");

    const productsCollection = db.collection("products");
    const ordersCollection = db.collection("orders");

    // Safe indexes only (no text index — apiStrict blocks it)
    await productsCollection.createIndex({ slug: 1 }, { unique: true });
    await productsCollection.createIndex({ isActive: 1 });
    await productsCollection.createIndex({ isFeatured: 1 });
    await productsCollection.createIndex({ createdAt: -1 });
    await ordersCollection.createIndex({ createdAt: -1 });
    await ordersCollection.createIndex({ orderId: 1 }, { unique: true });
    await ordersCollection.createIndex({ "customer.phone": 1 });

    // ─────────────────────────────────────────
    // PRODUCTS — public
    // ─────────────────────────────────────────

    app.get("/products", async (req, res) => {
      try {
        const {
          category,
          subcategory,
          featured,
          new: isNew,
          bestseller,
          search,
          sort,
          limit = "24",
          page = "1",
        } = req.query;

        const filter = { isActive: { $ne: false } };

        if (category) filter.category = String(category).toLowerCase();
        if (subcategory) filter.subcategory = String(subcategory).toLowerCase();
        if (featured === "true" || featured === "1") filter.isFeatured = true;
        if (isNew === "true" || isNew === "1") filter.isNewArrival = true;
        if (bestseller === "true" || bestseller === "1") filter.isBestSeller = true;

        if (search && String(search).trim()) {
          const q = String(search).trim();
          filter.$or = [
            { name: { $regex: q, $options: "i" } },
            { description: { $regex: q, $options: "i" } },
            { fabric: { $regex: q, $options: "i" } },
            { productCode: { $regex: q, $options: "i" } },
            { slug: { $regex: q, $options: "i" } },
          ];
        }

        let sortOpt = { createdAt: -1 };
        if (sort === "price-asc")
          sortOpt = { "pricing.discountPrice": 1, "pricing.regularPrice": 1 };
        if (sort === "price-desc")
          sortOpt = { "pricing.discountPrice": -1, "pricing.regularPrice": -1 };
        if (sort === "name") sortOpt = { name: 1 };
        if (sort === "oldest") sortOpt = { createdAt: 1 };

        const lim = Math.min(parseInt(limit, 10) || 24, 100);
        const pg = Math.max(parseInt(page, 10) || 1, 1);
        const skip = (pg - 1) * lim;

        const [items, total] = await Promise.all([
          productsCollection
            .find(filter)
            .sort(sortOpt)
            .skip(skip)
            .limit(lim)
            .toArray(),
          productsCollection.countDocuments(filter),
        ]);

        res.json({
          products: items,
          total,
          page: pg,
          limit: lim,
          pages: Math.ceil(total / lim) || 1,
        });
      } catch (err) {
        console.error("GET /products", err);
        res.status(500).json({ message: "Failed to fetch products" });
      }
    });

    // GET /products/id/:id
app.get("/products/id/:id", async (req, res) => {
  try {
    const { id } = req.params;
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid id" });
    }
    const product = await productsCollection.findOne({
      _id: new ObjectId(id),
    });
    if (!product) {
      return res.status(404).json({ message: "Product not found" });
    }
    res.json(product);
  } catch (err) {
    console.error("GET /products/id/:id", err);
    res.status(500).json({ message: "Failed to fetch product" });
  }
});

    app.get("/products/:slug", async (req, res) => {
      try {
        const product = await productsCollection.findOne({
          slug: req.params.slug,
          isActive: { $ne: false },
        });
        if (!product)
          return res.status(404).json({ message: "Product not found" });
        res.json(product);
      } catch (err) {
        console.error("GET /products/:slug", err);
        res.status(500).json({ message: "Failed to fetch product" });
      }
    });

    // ─────────────────────────────────────────
    // PRODUCTS — admin (open for now, JWT later)
    // ─────────────────────────────────────────

    app.post("/products", async (req, res) => {
      try {
        const body = req.body || {};
        if (!body.name || !body.slug) {
          return res
            .status(400)
            .json({ message: "name and slug are required" });
        }

        const existing = await productsCollection.findOne({ slug: body.slug });
        if (existing) {
          return res.status(409).json({ message: "Slug already exists" });
        }

        const now = new Date();
        const doc = {
          ...body,
          isActive: body.isActive !== false,
          isFeatured: !!body.isFeatured,
          isNewArrival: !!body.isNewArrival,
          isBestSeller: !!body.isBestSeller,
          createdAt: now,
          updatedAt: now,
        };

        const result = await productsCollection.insertOne(doc);
        res.status(201).json({ ...doc, _id: result.insertedId });
      } catch (err) {
        console.error("POST /products", err);
        res.status(500).json({ message: "Failed to create product" });
      }
    });

    app.patch("/products/:id", async (req, res) => {
      try {
        const { id } = req.params;
        if (!ObjectId.isValid(id)) {
          return res.status(400).json({ message: "Invalid id" });
        }

        const updates = { ...req.body, updatedAt: new Date() };
        delete updates._id;

        const result = await productsCollection.findOneAndUpdate(
          { _id: new ObjectId(id) },
          { $set: updates },
          { returnDocument: "after" }
        );

        if (!result)
          return res.status(404).json({ message: "Product not found" });
        res.json(result);
      } catch (err) {
        console.error("PATCH /products/:id", err);
        res.status(500).json({ message: "Failed to update product" });
      }
    });

    app.delete("/products/:id", async (req, res) => {
      try {
        const { id } = req.params;
        if (!ObjectId.isValid(id)) {
          return res.status(400).json({ message: "Invalid id" });
        }

        const result = await productsCollection.findOneAndUpdate(
          { _id: new ObjectId(id) },
          { $set: { isActive: false, updatedAt: new Date() } },
          { returnDocument: "after" }
        );

        if (!result)
          return res.status(404).json({ message: "Product not found" });
        res.json({ message: "Product deactivated", product: result });
      } catch (err) {
        console.error("DELETE /products/:id", err);
        res.status(500).json({ message: "Failed to delete product" });
      }
    });

    // ─────────────────────────────────────────
    // ORDERS
    // ─────────────────────────────────────────

    app.post("/orders", async (req, res) => {
      try {
        const {
          customer,
          deliveryArea,
          deliveryFee,
          paymentMethod,
          items,
          subtotal,
          total,
        } = req.body || {};

        if (!customer?.name || !customer?.phone || !customer?.address) {
          return res.status(400).json({
            message: "Customer name, phone and address required",
          });
        }
        if (!Array.isArray(items) || items.length === 0) {
          return res.status(400).json({ message: "Cart items required" });
        }

        const area = deliveryArea === "outside" ? "outside" : "dhaka";
        const fee =
          typeof deliveryFee === "number"
            ? deliveryFee
            : area === "dhaka"
              ? 80
              : 150;

        const orderId = `FBH-${Date.now().toString(36).toUpperCase()}`;

        const doc = {
          orderId,
          customer: {
            name: String(customer.name).trim(),
            phone: String(customer.phone).trim(),
            address: String(customer.address).trim(),
            note: customer.note ? String(customer.note).trim() : "",
          },
          deliveryArea: area,
          deliveryFee: fee,
          paymentMethod: paymentMethod || "COD",
          items: items.map((it) => ({
            slug: it.slug,
            name: it.name,
            productCode: it.productCode || "",
            color: it.color || "",
            colorName: it.colorName || "",
            length: it.length || "",
            qty: Number(it.qty) || 1,
            unitPrice: Number(it.unitPrice) || 0,
            image: it.image || "",
          })),
          subtotal: Number(subtotal) || 0,
          total: Number(total) || 0,
          status: "pending",
          createdAt: new Date(),
          updatedAt: new Date(),
        };

        const result = await ordersCollection.insertOne(doc);

        res.status(201).json({
          message: "Order placed",
          orderId: doc.orderId,
          _id: result.insertedId,
          order: { ...doc, _id: result.insertedId },
        });
      } catch (err) {
        console.error("POST /orders", err);
        res.status(500).json({ message: "Failed to place order" });
      }
    });

    app.get("/orders", async (req, res) => {
      try {
        const { status, phone, limit = "50", page = "1" } = req.query;
        const filter = {};

        if (status) filter.status = String(status).toLowerCase();
        if (phone)
          filter["customer.phone"] = {
            $regex: String(phone),
            $options: "i",
          };

        const lim = Math.min(parseInt(limit, 10) || 50, 200);
        const pg = Math.max(parseInt(page, 10) || 1, 1);
        const skip = (pg - 1) * lim;

        const [items, total] = await Promise.all([
          ordersCollection
            .find(filter)
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(lim)
            .toArray(),
          ordersCollection.countDocuments(filter),
        ]);

        res.json({
          orders: items,
          total,
          page: pg,
          limit: lim,
          pages: Math.ceil(total / lim) || 1,
        });
      } catch (err) {
        console.error("GET /orders", err);
        res.status(500).json({ message: "Failed to fetch orders" });
      }
    });

    app.get("/orders/:orderId", async (req, res) => {
      try {
        const { orderId } = req.params;
        let order = null;

        if (ObjectId.isValid(orderId) && orderId.length === 24) {
          order = await ordersCollection.findOne({
            _id: new ObjectId(orderId),
          });
        }
        if (!order) {
          order = await ordersCollection.findOne({ orderId });
        }

        if (!order)
          return res.status(404).json({ message: "Order not found" });
        res.json(order);
      } catch (err) {
        console.error("GET /orders/:orderId", err);
        res.status(500).json({ message: "Failed to fetch order" });
      }
    });

    app.patch("/orders/:id/status", async (req, res) => {
      try {
        const { id } = req.params;
        const { status } = req.body || {};
        const allowed = [
          "pending",
          "confirmed",
          "shipped",
          "delivered",
          "cancelled",
        ];

        if (!status || !allowed.includes(String(status).toLowerCase())) {
          return res.status(400).json({
            message: `status must be one of: ${allowed.join(", ")}`,
          });
        }

        const filter =
          ObjectId.isValid(id) && id.length === 24
            ? { _id: new ObjectId(id) }
            : { orderId: id };

        const result = await ordersCollection.findOneAndUpdate(
          filter,
          {
            $set: {
              status: String(status).toLowerCase(),
              updatedAt: new Date(),
            },
          },
          { returnDocument: "after" }
        );

        if (!result)
          return res.status(404).json({ message: "Order not found" });
        res.json(result);
      } catch (err) {
        console.error("PATCH /orders/:id/status", err);
        res.status(500).json({ message: "Failed to update order status" });
      }
    });

    // ─────────────────────────────────────────
    // ADMIN STATS
    // ─────────────────────────────────────────

    app.get("/admin/stats", async (req, res) => {
      try {
        const [productCount, orderCount, pendingOrders, products] =
          await Promise.all([
            productsCollection.countDocuments({ isActive: { $ne: false } }),
            ordersCollection.countDocuments({}),
            ordersCollection.countDocuments({ status: "pending" }),
            productsCollection
              .find({ isActive: { $ne: false } })
              .project({ name: 1, slug: 1, "colors.stock": 1 })
              .limit(200)
              .toArray(),
          ]);

        const lowStock = products.filter((p) => {
          const stocks = (p.colors || []).map((c) => Number(c.stock) || 0);
          const total = stocks.reduce((a, b) => a + b, 0);
          return total > 0 && total <= 5;
        }).length;

        res.json({
          products: productCount,
          orders: orderCount,
          pendingOrders,
          lowStock,
        });
      } catch (err) {
        console.error("GET /admin/stats", err);
        res.status(500).json({ message: "Failed to fetch stats" });
      }
    });

    await client.db("admin").command({ ping: 1 });
    console.log("Successfully connected to MongoDB!");
  } catch (error) {
    console.error("Failed to connect to MongoDB:", error);
    process.exit(1);
  }
};

run().catch(console.dir);

app.get("/", (req, res) => {
  res.send("Fatiha Burka House API is running...");
});

app.listen(port, () => {
  console.log(`Server listening on port ${port}`);
});