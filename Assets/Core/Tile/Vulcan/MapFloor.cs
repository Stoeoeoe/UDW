using UnityEngine;

namespace Core.Tile.Vulcanus
{
    /// <summary>
    /// One floor of an interior map: the root of the floor's tiles, entities, anchors, triggers and collisions. The
    /// map's floors show one at a time; content on every floor sits outside them.
    /// </summary>
    public class MapFloor : MonoBehaviour
    {
        [SerializeField] private string floorId;

        public string FloorId => floorId;

        public void Configure(string id) => floorId = id;

        /// <summary>Shows the floor something stands on and hides the map's other floors; nothing for every-floor content.</summary>
        public static void ShowFloorOf(Component content)
        {
            var shown = content.GetComponentInParent<MapFloor>(true);
            if (!shown) return;
            foreach (Transform sibling in shown.transform.parent)
                if (sibling.TryGetComponent<MapFloor>(out var floor))
                    floor.gameObject.SetActive(floor == shown);
        }
    }
}
