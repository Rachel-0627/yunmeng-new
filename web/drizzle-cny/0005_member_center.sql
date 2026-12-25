ALTER TABLE "users" ADD COLUMN "member_no" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "session_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "users_member_no_uq" ON "users" USING btree ("member_no");--> statement-breakpoint
-- 给已有用户补会员编号：随机 8 位数字，撞号就换一个
DO $$
DECLARE u record; n text;
BEGIN
  FOR u IN SELECT id FROM users WHERE member_no IS NULL LOOP
    LOOP
      n := (10000000 + floor(random() * 90000000))::bigint::text;
      EXIT WHEN NOT EXISTS (SELECT 1 FROM users WHERE member_no = n);
    END LOOP;
    UPDATE users SET member_no = n WHERE id = u.id;
  END LOOP;
END $$;
