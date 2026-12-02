using Core.Common.Editor;
using NUnit.Framework;
using UnityEngine;
using Object = UnityEngine.Object;

namespace Core.World.Editor
{
    public class UprightSpriteTests
    {
        private sealed class Flat : IGroundHeight
        {
            public float Level;
            public float GroundHeight(Vector2 mapPosition) => Level;
        }

        [Test]
        public void ATopDownSpriteStandsOnItsBottomEdgeWhereTheDrawingHasIt()
        {
            var texture = new Texture2D(16, 16);
            var sprite = Sprite.Create(texture, new Rect(0, 0, 16, 16), new Vector2(0.5f, 0.5f), 16);
            var root = new GameObject("Pickup");
            var material = new Material(Shader.Find("Sprites/Default"));
            try
            {
                root.transform.position = new Vector3(2.5f, 3, 0);
                var visual = new GameObject("Visual", typeof(SpriteRenderer));
                visual.transform.SetParent(root.transform, false);
                visual.GetComponent<SpriteRenderer>().sprite = sprite;
                var upright = visual.AddComponent<UprightSprite>();
                upright.Bind(new Flat { Level = 2 }, material, Vector2.zero, onBottomEdge: true);

                // Its bottom edge lay half a tile below the ground point; it stands there, on the level-2 ground, with
                // its centre half a tile up.
                Assert.That(visual.transform.position.x, Is.EqualTo(2.5f).Within(1e-5f));
                Assert.That(visual.transform.position.y, Is.EqualTo(2.5f).Within(1e-5f));
                Assert.That(-visual.transform.position.z, Is.EqualTo(2.5f).Within(1e-5f));

                // A pickup lifting its art half a tile up the screen raises it as far, standing on the same spot.
                visual.transform.localPosition = new Vector3(0, 0.5f, 0);
                Reflect.Call(upright, "LateUpdate");
                Assert.That(visual.transform.position.y, Is.EqualTo(2.5f).Within(1e-5f));
                Assert.That(-visual.transform.position.z, Is.EqualTo(3f).Within(1e-5f));
                Reflect.Call(upright, "LateUpdate");
                Assert.That(-visual.transform.position.z, Is.EqualTo(3f).Within(1e-5f), "The lift holds until moved again.");

                // Putting the art back where it was authored sets it down again.
                visual.transform.localPosition = Vector3.zero;
                Reflect.Call(upright, "LateUpdate");
                Assert.That(-visual.transform.position.z, Is.EqualTo(2.5f).Within(1e-5f));
            }
            finally
            {
                Object.DestroyImmediate(root);
                Object.DestroyImmediate(sprite);
                Object.DestroyImmediate(texture);
                Object.DestroyImmediate(material);
            }
        }
    }
}
