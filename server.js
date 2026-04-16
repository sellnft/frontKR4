const { Sequelize, DataTypes } = require("sequelize")
const express = require("express")

const app = express()
app.use(express.json())

const sequelize = new Sequelize("kr4db", "postgres", null, {
    host: "localhost",
    dialect: "postgres"
});

(async () => {
    await sequelize.authenticate()
    console.log("DB connected")
        
    await sequelize.sync({ force: true })
    console.log("Database synced")
        
    const PORT = 3000;
    app.listen(PORT, () => {
        console.log(`Server running on http://localhost:${PORT}`);
    });
}
)()

const User = sequelize.define("User", {
    id: {type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true, allowNull: false},
    first_name: {type: DataTypes.STRING, allowNull: false},
    last_name: {type: DataTypes.STRING, allowNull: false},
    age: {type: DataTypes.INTEGER, allowNull: false}
},
{   
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at'

})


app.post("/api/users", async (req, res) => {
    try {
        const {first_name, last_name, age} = req.body
        const user = await User.create({
            first_name,
            last_name,
            age
        })
        res.status(201).send(user);
    } catch (err) {
        res.status(400).send(err.message)
    }
})

app.get("/api/users", async (req, res) => {
    try {
        const users = await User.findAll()
        if (users.length != 0) {
            res.send(users)
        } else {
            res.status(404).send({ error: "No users" })
        }
    } catch (err) {
        res.status(500).send(err.message)
    }
})

app.get("/api/users/:id", async (req, res) => {
    try {
        const user = await User.findAll({ where: {id: req.params.id} })
        if (user.length != 0) {
            res.send(user)
        } else {
            res.status(404).send({ error: "No users with such ID" })
        }
    } catch (err) {
        res.status(500).send(err.message)
    }
})

app.patch("/api/users/:id", async (req, res) => {
    try {
        const user = await User.update(req.body, {
            where: { id: req.params.id },
            returning: true,
        })
        res.send(user)
    } catch (err) {
        res.status(400).send(err.message)
    }
})

app.delete("/api/users/:id", async (req, res) => {
    try {
        await User.destroy({ where: { id: req.params.id }})
        res.send({ message: "User deleted"})
    } catch(err) {
        res.status(500).send(err.message)
    }
})
