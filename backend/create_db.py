from db import init_db, seed_demo_data


if __name__ == "__main__":
    init_db()
    seed_demo_data()
    print("Database initialized and seeded successfully.")
