using System;
using Core.Common.Editor;
using NUnit.Framework;
using UnityEngine;
using UnityEngine.TestTools.Utils;
using Object = UnityEngine.Object;

namespace Core.World.Editor
{
    public class GroundMeshTests
    {
        private GameObject _object;
        private GroundSurface _previous;
        private Material _material;

        [SetUp]
        public void SetUp()
        {
            _previous = GroundSurface.Current;
            // Setting the ground stands up every ground object in the process, whatever tests left behind, so it needs a
            // real sprite material.
            _material = new Material(Shader.Find("Sprites/Default"));
        }

        [TearDown]
        public void TearDown()
        {
            // EditMode does not call OnDisable, which takes the object off the set the ground stands up.
            if (_object && _object.TryGetComponent<GroundObject>(out var standing)) GameTestFixture.Invoke(standing, "OnDisable");
            GroundSurface.Current = _previous;
            if (_object) Object.DestroyImmediate(_object);
            Object.DestroyImmediate(_material);
        }

        /// <summary>Flat ground two levels up under a 2 x 2 tile world, with a ground object and a mesh child on it.</summary>
        private GameObject StandOnLevelTwo(Vector2 rootPosition)
        {
            var maps = new WorldMaps(2, 2);
            Array.Fill(maps.Levels, 2);
            _object = new GameObject("Object", typeof(GroundObject));
            _object.transform.position = rootPosition;
            var mesh = new GameObject("Mesh", typeof(GroundMesh));
            mesh.transform.SetParent(_object.transform, false);
            GroundSurface.Current = new GroundSurface(new TerrainHeightField(maps, 1), _material, new Vector2(0, -0.5f), null);
            GameTestFixture.Invoke(_object.GetComponent<GroundObject>(), "OnEnable");
            return mesh;
        }

        [Test]
        public void AGroundObjectStandsItsMeshOnItsUpAxisAtTheHeightOfTheGroundUnderIt()
        {
            // The ground point lies half a tile above the root, as the scenery sits half a tile below the logical cells.
            var mesh = StandOnLevelTwo(new Vector2(1f, 0.5f));

            var near = new Vector3EqualityComparer(0.001f);
            Assert.That(mesh.transform.position, Is.EqualTo(new Vector3(1f, 0.5f, -2f)).Using(near), "At the ground's height.");
            Assert.That(mesh.transform.up, Is.EqualTo(Vector3.back).Using(near), "Its up becomes height, which runs along -Z.");
            Assert.That(-mesh.transform.forward, Is.EqualTo(Vector3.down).Using(near), "Its front faces south.");
        }

        [Test]
        public void ASpinningMeshKeepsItsUpAxisWhileItTurns()
        {
            var mesh = StandOnLevelTwo(new Vector2(1f, 0.5f));
            var model = new GameObject("Model", typeof(Spin));
            model.transform.SetParent(mesh.transform, false);

            model.transform.localRotation = Quaternion.Euler(0, 137, 0);

            Assert.That(model.transform.up, Is.EqualTo(Vector3.back).Using(new Vector3EqualityComparer(0.001f)));
        }

        [Test]
        public void AGroundMeshNeedsAParentToHoldTheGroundPoint()
        {
            _object = new GameObject("Mesh", typeof(GroundMesh));

            Assert.That(() => _object.GetComponent<GroundMesh>().Bind(new TerrainHeightField(new WorldMaps(1, 1), 1), Vector2.zero),
                Throws.InvalidOperationException);
        }
    }
}
