using System.Reflection;
using Character;
using Core.Common.Editor;
using NUnit.Framework;
using UnityEditor;
using UnityEngine;
using Object = UnityEngine.Object;

namespace Core.World.Editor
{
    public sealed class CameraFollowTests
    {
        private sealed class FlatGround : IGroundHeight
        {
            public float Level;
            public float GroundHeight(Vector2 mapPosition) => Level;
        }

        [Test]
        public void MovingInsideDeadZoneLeavesFocusUnchanged()
        {
            var focus = new Vector2(10f, 5f);
            var dead = new Vector2(2.5f, 2f);
            var soft = new Vector2(6f, 6f);
            var damping = new Vector2(0.45f, 0.55f);

            var steppedRight = CameraFollow.StepFraming(focus, focus + new Vector2(1.24f, 0f), dead, soft, damping, 0.016f);
            var steppedLeft = CameraFollow.StepFraming(focus, focus + new Vector2(-1.24f, 0f), dead, soft, damping, 0.016f);
            var steppedUp = CameraFollow.StepFraming(focus, focus + new Vector2(0f, 0.99f), dead, soft, damping, 0.016f);
            var steppedDown = CameraFollow.StepFraming(focus, focus + new Vector2(0f, -0.99f), dead, soft, damping, 0.016f);

            Assert.That(steppedRight, Is.EqualTo(focus));
            Assert.That(steppedLeft, Is.EqualTo(focus));
            Assert.That(steppedUp, Is.EqualTo(focus));
            Assert.That(steppedDown, Is.EqualTo(focus));
        }

        [Test]
        public void MovingPastDeadZoneEasesTowardBoundaryWithoutOvershoot()
        {
            var focus = Vector2.zero;
            var target = new Vector2(2.25f, 2f); // 1 tile past dead zone on both axes
            var dead = new Vector2(2.5f, 2f);
            var soft = new Vector2(6f, 6f);
            var damping = new Vector2(0.45f, 0.55f);

            var step1 = CameraFollow.StepFraming(focus, target, dead, soft, damping, 0.1f);
            Assert.That(step1.x, Is.GreaterThan(0f).And.LessThan(1f));
            Assert.That(step1.y, Is.GreaterThan(0f).And.LessThan(1f));

            var settled = step1;
            for (int i = 0; i < 60; i++)
                settled = CameraFollow.StepFraming(settled, target, dead, soft, damping, 1f / 60f);

            Assert.That(settled.x, Is.EqualTo(1f).Within(0.01f));
            Assert.That(settled.y, Is.EqualTo(1f).Within(0.01f));
        }

        [Test]
        public void ZeroDampingSnapsImmediatelyToDeadZoneEdge()
        {
            var dead = new Vector2(2f, 2f);
            var soft = new Vector2(6f, 6f);

            var next = CameraFollow.StepFraming(Vector2.zero, new Vector2(3f, -2.5f), dead, soft, Vector2.zero, 0.016f);
            Assert.That(next.x, Is.EqualTo(2f).Within(1e-5f));
            Assert.That(next.y, Is.EqualTo(-1.5f).Within(1e-5f));
        }

        [Test]
        public void SoftZoneClampsFastMovementWithoutLaggingBehindOuterWindow()
        {
            var dead = new Vector2(2.5f, 2f);
            var soft = new Vector2(6f, 6f);
            var damping = new Vector2(0.45f, 0.55f);
            var target = new Vector2(12f, -10f);

            var next = CameraFollow.StepFraming(Vector2.zero, target, dead, soft, damping, 0.016f);
            Assert.That(target.x - next.x, Is.LessThanOrEqualTo(soft.x * 0.5f + 1e-5f));
            Assert.That(next.y - target.y, Is.LessThanOrEqualTo(soft.y * 0.5f + 1e-5f));
        }

        [Test]
        public void SoftZoneSmallerThanDeadZoneClampsToDeadZone()
        {
            var dead = new Vector2(4f, 4f);
            var soft = new Vector2(1f, 1f);
            var next = CameraFollow.StepFraming(Vector2.zero, new Vector2(5f, -5f), dead, soft, new Vector2(1f, 1f), 0.016f);

            Assert.That(next.x, Is.EqualTo(3f).Within(1e-5f));
            Assert.That(next.y, Is.EqualTo(-3f).Within(1e-5f));
        }

        [Test]
        public void LowResCameraPrefabUsesDeadZoneFramingWithoutSixSecondHeightFade()
        {
            var prefab = AssetDatabase.LoadAssetAtPath<GameObject>(
                "Assets/Core/World/LowResCamera.prefab");
            Assert.That(prefab, Is.Not.Null);

            var follow = prefab.GetComponent<CameraFollow>();
            Assert.That(follow, Is.Not.Null);
            Assert.That(typeof(CameraFollow).GetField("heightSmoothing",
                BindingFlags.Instance | BindingFlags.NonPublic), Is.Null);

            var deadZone = (Vector2)typeof(CameraFollow).GetField("deadZoneSize",
                BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(follow);
            var softZone = (Vector2)typeof(CameraFollow).GetField("softZoneSize",
                BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(follow);
            var damping = (Vector2)typeof(CameraFollow).GetField("damping",
                BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(follow);

            Assert.That(deadZone.x, Is.GreaterThan(0f));
            Assert.That(deadZone.y, Is.GreaterThan(0f));
            Assert.That(softZone.x, Is.GreaterThanOrEqualTo(deadZone.x));
            Assert.That(softZone.y, Is.GreaterThanOrEqualTo(deadZone.y));
            Assert.That(damping.x, Is.GreaterThan(0f).And.LessThan(2f));
            Assert.That(damping.y, Is.GreaterThan(0f).And.LessThan(2f));
        }

        [Test]
        public void FollowSnapsFirstFrameThenHoldsStillInsideDeadZoneAndEasesOnLedgeHeightChange()
        {
            var root = new GameObject("Camera fixture");
            var character = new GameObject("Character", typeof(Rigidbody2D), typeof(BoxCollider2D), typeof(GameCharacter));
            var graphics = new GameObject("Graphics", typeof(SpriteRenderer));
            var spriteTex = new Texture2D(16, 16);
            var sprite = Sprite.Create(spriteTex, new Rect(0, 0, 16, 16), new Vector2(0.5f, 0.5f), 16);
            var material = new Material(Shader.Find("Sprites/Default"));
            try
            {
                graphics.transform.SetParent(character.transform, false);
                graphics.GetComponent<SpriteRenderer>().sprite = sprite;

                var ground = new FlatGround { Level = 0f };
                var upright = graphics.AddComponent<UprightSprite>();
                upright.Bind(ground, material);

                var controller = character.GetComponent<Controller2D>();
                Reflect.Call(controller, "Awake");
                typeof(GameCharacter).GetProperty(nameof(GameCharacter.Controller))!
                    .SetValue(character.GetComponent<GameCharacter>(), controller);

                var movement = character.AddComponent<TerrainMovement>();
                Reflect.Call(movement, "ReadCharacterBody");
                typeof(TerrainMovement).GetProperty(nameof(TerrainMovement.Upright))!
                    .SetValue(movement, upright);

                root.AddComponent<UnityEngine.Camera>();
                var lowRes = root.AddComponent<LowResCamera>();
                var follow = root.AddComponent<CameraFollow>();
                Reflect.Call(follow, "Awake");

                character.transform.position = new Vector3(10f, 5f, 0f);
                upright.SetResolvedPose(0f, inAir: false, shadowHeight: null);
                follow.Follow(movement);

                // First step snaps directly to the character's view position.
                follow.Step(1f / 60f);
                Assert.That(lowRes.Focus, Is.EqualTo(new Vector2(10f, 5f)));

                // Small left/right motion inside the dead zone (even with velocity lead) leaves the camera still.
                var body = character.GetComponent<Rigidbody2D>();
                body.linearVelocity = new Vector2(4f, 0f);
                character.transform.position = new Vector3(10.6f, 5f, 0f);
                follow.Step(1f / 60f);
                Assert.That(lowRes.Focus, Is.EqualTo(new Vector2(10f, 5f)));

                body.linearVelocity = new Vector2(-4f, 0f);
                character.transform.position = new Vector3(9.4f, 5f, 0f);
                follow.Step(1f / 60f);
                Assert.That(lowRes.Focus, Is.EqualTo(new Vector2(10f, 5f)));

                // Jumping in place (higher body height while airborne) does not bob the camera.
                body.linearVelocity = Vector2.zero;
                upright.SetResolvedPose(1.5f, inAir: true, shadowHeight: 0f);
                follow.Step(1f / 60f);
                Assert.That(lowRes.Focus, Is.EqualTo(new Vector2(10f, 5f)));

                // Landing on a ledge 2 tiles higher pushes past the vertical dead zone and eases up promptly.
                upright.SetResolvedPose(2f, inAir: false, shadowHeight: null);
                for (int i = 0; i < 30; i++)
                    follow.Step(1f / 60f);
                Assert.That(lowRes.Focus.y, Is.GreaterThan(5.9f).And.LessThanOrEqualTo(6f));

                // Dropping down off the ledge tracks downward smoothly once past the dead zone.
                upright.SetResolvedPose(-1f, inAir: true, shadowHeight: -1f);
                for (int i = 0; i < 30; i++)
                    follow.Step(1f / 60f);
                Assert.That(lowRes.Focus.y, Is.LessThan(5.5f));
            }
            finally
            {
                Object.DestroyImmediate(root);
                Object.DestroyImmediate(character);
                Object.DestroyImmediate(sprite);
                Object.DestroyImmediate(spriteTex);
                Object.DestroyImmediate(material);
            }
        }

        [Test]
        public void TerrainBodyInterpolatesBetweenFixedStepsAndSnapsOnPlace()
        {
            var floor = new GameObject("Floor", typeof(BoxCollider));
            var character = new GameObject("Character");
            var capsuleGo = new GameObject("Capsule", typeof(CapsuleCollider));
            try
            {
                floor.layer = 0;
                var box = floor.GetComponent<BoxCollider>();
                box.center = new Vector3(10f, 10f, 0.5f);
                box.size = new Vector3(40f, 40f, 1f);

                capsuleGo.transform.SetParent(character.transform, false);
                var capsule = capsuleGo.GetComponent<CapsuleCollider>();
                capsule.direction = 2;
                capsule.radius = 0.3f;
                capsule.height = 1.5f;
                capsule.center = new Vector3(0f, 0f, -0.75f);

                var body = new TerrainBody3D(character.transform, capsule, Vector2.zero, 1 << 0);
                body.PlaceOnGround(new Vector2(5f, 5f), 0f);
                Assert.That(character.transform.position.x, Is.EqualTo(5f).Within(1e-5f));

                body.Move(new Vector3(0.12f, 0f, 0f), 0.02f, followGround: true, out _);
                Assert.That(body.Position.x, Is.EqualTo(5.12f).Within(1e-4f));

                var half = body.ApplyVisualPosition(0.5f);
                Assert.That(half.x, Is.EqualTo(5.06f).Within(1e-4f));
                Assert.That(character.transform.position.x, Is.EqualTo(5.06f).Within(1e-4f));

                body.RestorePhysicsPosition();
                Assert.That(character.transform.position.x, Is.EqualTo(5.12f).Within(1e-4f));

                // Teleporting via PlaceOnGround snaps without interpolating from the previous position.
                body.PlaceOnGround(new Vector2(20f, 5f), 0f);
                body.ApplyVisualPosition(0f);
                Assert.That(character.transform.position.x, Is.EqualTo(20f).Within(1e-4f));
            }
            finally
            {
                Object.DestroyImmediate(floor);
                Object.DestroyImmediate(character);
            }
        }
    }
}
